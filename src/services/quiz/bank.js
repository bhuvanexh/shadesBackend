// Words for the friend quiz (Phase 55, spec §11.5). Decoys are well-known names we typed ourselves,
// so a wrong option is always plausible; pairs are the either-ors the owner taps through.

export const DECOYS = Object.freeze({
  artist:
    'Arijit Singh|The Weeknd|Prateek Kuhad|Taylor Swift|AP Dhillon|Coldplay|Anuv Jain|Billie Eilish|Seedhe Maut|Radiohead|Shreya Ghoshal|Drake|The Local Train|Lana Del Rey|Nucleya|Arctic Monkeys|Kishore Kumar|BTS|Hanumankind|Frank Ocean|Lucky Ali|Dua Lipa|Diljit Dosanjh|Daft Punk',
  album:
    'Rockstar|After Hours|Random Access Memories|1989|Aashiqui 2|OK Computer|Blonde|AM|Dil Se|Currents|DAMN.|Rumours|Gully Boy|Abbey Road|Un Verano Sin Ti|Lagaan',
  song: 'Kun Faya Kun|Blinding Lights|Tum Hi Ho|Bohemian Rhapsody|Kesariya|Yellow|Channa Mereya|Mr. Brightside|Husn|Riptide|Excuses|Creep|Iktara|Sweater Weather|Agar Tum Saath Ho|Bad Guy|cold/mess|Do I Wanna Know?|Chaiyya Chaiyya|Starboy',
  film: 'Interstellar|Gangs of Wasseypur|Fight Club|3 Idiots|La La Land|Tumbbad|Parasite|Zindagi Na Milegi Dobara|The Dark Knight|Kabhi Khushi Kabhie Gham|Whiplash|Dangal|Spirited Away|Andhadhun|Pulp Fiction|Queen|Everything Everywhere All at Once|Masaan|Titanic|Hera Pheri|Get Out|Barfi!|Dune|RRR',
  director:
    'Christopher Nolan|Anurag Kashyap|Greta Gerwig|Imtiaz Ali|Bong Joon Ho|Zoya Akhtar|Quentin Tarantino|S. S. Rajamouli|Wes Anderson|Sanjay Leela Bhansali|Denis Villeneuve|Mani Ratnam|Martin Scorsese|Rajkumar Hirani|David Fincher|Satyajit Ray',
  book: 'The Alchemist|Sapiens|Norwegian Wood|The White Tiger|Harry Potter|Atomic Habits|1984|The God of Small Things|Train to Pakistan|The Kite Runner|A Little Life|Midnight’s Children|The Bell Jar|Malgudi Days|The Secret History|Gone Girl|Animal Farm|The Palace of Illusions',
  author:
    'Haruki Murakami|Ruskin Bond|Sally Rooney|Arundhati Roy|George Orwell|Chetan Bhagat|Agatha Christie|R. K. Narayan|Colleen Hoover|Fyodor Dostoevsky|Jhumpa Lahiri|Stephen King|Amitav Ghosh|Jane Austen|Khaled Hosseini|Saadat Hasan Manto',
});

/** Either-ors: [id, option a, option b]. The owner answers some; friends guess what they said. */
export const PAIRS = Object.freeze(
  [
    ['chai', 'Chai', 'Coffee'],
    ['momo', 'Steamed momos', 'Fried momos'],
    ['seat', 'Window seat', 'Aisle seat'],
    ['subs', 'Subtitles on', 'Subtitles off'],
    ['gig', 'Front row at a gig', 'Near the exit'],
    ['album', 'Album, start to end', 'Everything on shuffle'],
    ['plan', 'Plans it a week before', 'Decides at 8 pm'],
    ['season', 'Delhi winter', 'Delhi monsoon'],
    ['book', 'The book', 'The film of the book'],
    ['reply', 'Replies in a minute', 'Replies in three days'],
    ['night', 'Up till 3 am', 'Asleep by 11'],
    ['paani', 'Teekha paani', 'Meetha paani'],
    ['cry', 'Cries at films', 'Says it was dust'],
    ['ride', 'Metro', 'Cab, always'],
  ].map(([id, a, b]) => Object.freeze({ id, a, b })),
);
