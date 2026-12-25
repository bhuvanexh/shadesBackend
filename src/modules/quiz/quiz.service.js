import TasteQuiz from '../../models/TasteQuiz.js';
import TasteQuizPlay from '../../models/TasteQuizPlay.js';
import User from '../../models/User.js';
import { NOTIFICATION_TYPES } from '../../models/Notification.js';
import ApiError from '../../utils/ApiError.js';
import { randomCode } from '../../utils/code.js';
import { checkNickname } from '../../services/moderation/nickname.js';
import {
  interleave,
  isPair,
  pairQuestions,
  pairsFor,
  picksByKind,
  scoreOf,
  tasteQuestions,
} from '../../services/quiz/build.js';
import { blockedIdsFor } from '../people/people.service.js';
import { getShadesFor } from '../shades/shade.service.js';
import { notify } from '../notifications/notification.service.js';

// The friend quiz (Phase 55, spec §11.5). The owner taps five either-ors and gets a link; a friend
// answers with just a name, no account. Making the quiz is the owner's choice to let its questions
// show some of their picks. Answers are graded here and shown only after playing.

const BOARD_SIZE = 20;
export const PLAYS_MAX = 200;

const publicOwner = (u) => ({ username: u.username, avatarId: u.avatarId });
const publicQuestion = ({ id, prompt, options }) => ({ id, prompt, options });

const boardFor = async (quiz, { owner = false, deviceHash = null } = {}) => {
  const plays = await TasteQuizPlay.find({ quizId: quiz._id })
    .sort({ score: -1, createdAt: 1 })
    .limit(owner ? PLAYS_MAX : BOARD_SIZE)
    .lean();
  return plays.map((p) => ({
    ...(owner ? { id: String(p._id) } : {}),
    name: p.name,
    score: p.score,
    you: Boolean(deviceHash) && p.deviceHash === deviceHash,
  }));
};

const resultOf = (quiz, play) => ({
  name: play.name,
  score: play.score,
  answers: play.answers,
  right: quiz.questions.map((q) => q.answer),
});

/** GET /quiz/mine: your quiz and who played, plus five either-ors to make a new one with. */
export const mine = async (user) => {
  const [quiz, shades] = await Promise.all([
    TasteQuiz.findOne({ ownerId: user._id }).lean(),
    getShadesFor(user._id),
  ]);
  const picks = Object.values(picksByKind(shades)).flat().length;
  return {
    picks,
    pairs: pairsFor(Math.random),
    quiz: quiz && {
      code: quiz.code,
      createdAt: quiz.createdAt,
      total: quiz.questions.length,
      board: await boardFor(quiz, { owner: true }),
    },
  };
};

const removeQuiz = async (ownerId) => {
  await Promise.all([TasteQuiz.deleteOne({ ownerId }), TasteQuizPlay.deleteMany({ ownerId })]);
};

/** POST /quiz: make it (replacing the last one, its scores and its link). */
export const create = async (user, { pairs }) => {
  if (!Object.keys(pairs).every(isPair))
    throw new ApiError(400, 'Unknown question', ['pairs'], 'QUIZ_PAIR');
  const picks = picksByKind(await getShadesFor(user._id));
  const taste = tasteQuestions(user.username, picks, Math.random);
  if (!taste.length)
    throw new ApiError(
      400,
      'Add a favourite first, so there’s something to ask',
      [],
      'NEEDS_SHADE',
    );
  const questions = interleave(taste, pairQuestions(user.username, pairs));
  await removeQuiz(user._id);
  const quiz = await TasteQuiz.create({ code: randomCode(8), ownerId: user._id, questions });
  return { code: quiz.code, total: questions.length };
};

/** DELETE /quiz/mine */
export const remove = async (user) => {
  await removeQuiz(user._id);
  return { removed: true };
};

/** DELETE /quiz/mine/plays/:id: take a name off your board. */
export const removePlay = async (user, id) => {
  const { deletedCount } = await TasteQuizPlay.deleteOne({ _id: id, ownerId: user._id });
  if (!deletedCount) throw new ApiError(404, 'Not on your board');
  return { removed: true };
};

const load = async (code, viewer) => {
  const gone = () => new ApiError(404, 'This quiz is gone', [], 'QUIZ_GONE');
  const quiz = await TasteQuiz.findOne({ code }).lean();
  if (!quiz) throw gone();
  const owner = await User.findOne({ _id: quiz.ownerId, isActive: true }).lean();
  if (!owner) throw gone();
  if (viewer && (await blockedIdsFor(viewer._id)).has(String(owner._id))) throw gone();
  return { quiz, owner, isOwner: Boolean(viewer) && String(viewer._id) === String(owner._id) };
};

/** GET /quiz/:code (public): the questions without answers; your result once you've played. */
export const get = async (code, { viewer, deviceHash }) => {
  const { quiz, owner, isOwner } = await load(code, viewer);
  const played = deviceHash
    ? await TasteQuizPlay.findOne({ quizId: quiz._id, deviceHash }).lean()
    : null;
  return {
    code: quiz.code,
    owner: publicOwner(owner),
    isOwner,
    questions: quiz.questions.map(publicQuestion),
    you: played ? resultOf(quiz, played) : null,
    // The scores show once you've played, so nobody plays to a number.
    board: played || isOwner ? await boardFor(quiz, { deviceHash }) : [],
    plays: await TasteQuizPlay.countDocuments({ quizId: quiz._id }),
  };
};

/** POST /quiz/:code/play: one go per phone. */
export const play = async (code, body, { viewer, deviceHash }) => {
  const { quiz, owner, isOwner } = await load(code, viewer);
  if (isOwner) throw new ApiError(400, 'It’s your own quiz. Send it to a friend', [], 'OWN_QUIZ');
  const name = checkNickname(body.name);
  const inRange = (a, i) => a < quiz.questions[i].options.length;
  if (body.answers.length !== quiz.questions.length || !body.answers.every(inRange))
    throw new ApiError(400, 'Answer every question', ['answers'], 'QUIZ_ANSWERS');
  const count = await TasteQuizPlay.countDocuments({ quizId: quiz._id });
  if (count >= PLAYS_MAX) throw new ApiError(409, 'This quiz is full', [], 'QUIZ_FULL');

  const score = scoreOf(quiz.questions, body.answers);
  let made;
  try {
    made = await TasteQuizPlay.create({
      quizId: quiz._id,
      ownerId: owner._id,
      deviceHash,
      name,
      answers: body.answers,
      score,
    });
  } catch (err) {
    if (err.code !== 11000) throw err;
    throw new ApiError(409, 'You’ve already played this one', [], 'QUIZ_PLAYED');
  }
  await notify(owner._id, NOTIFICATION_TYPES.QUIZ_PLAYED, {
    data: { name, score, total: quiz.questions.length, code: quiz.code },
  });
  return {
    you: resultOf(quiz, made),
    board: await boardFor(quiz, { deviceHash }),
    plays: count + 1,
  };
};
