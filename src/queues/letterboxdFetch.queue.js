import { makeQueue } from '../config/bull.js';

export default makeQueue('letterboxd-fetch');
