import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as MessagingService from './messaging.service.js';

export const listConversations = asyncWrapper(async (req, res) => {
  const data = await MessagingService.listConversations(req.user._id);
  res.status(200).json(new ApiResponse(200, data));
});

export const listMessages = asyncWrapper(async (req, res) => {
  const data = await MessagingService.listMessages(req.user._id, req.params.id, {
    before: req.query.before,
    limit: req.query.limit,
  });
  res.status(200).json(new ApiResponse(200, data));
});

export const sendMessage = asyncWrapper(async (req, res) => {
  const data = await MessagingService.sendMessage(req.user._id, req.params.id, req.body);
  res.status(201).json(new ApiResponse(201, data, 'Message sent'));
});
