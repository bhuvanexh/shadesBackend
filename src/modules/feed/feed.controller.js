import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as FeedService from './feed.service.js';

export const listFeed = asyncWrapper(async (req, res) => {
  const data = await FeedService.listFeed({
    shade: req.query.shade,
    country: req.query.country,
    state: req.query.state,
    city: req.query.city,
    page: req.query.page,
    search: req.query.search,
    requesterId: req.user._id,
  });
  res.status(200).json(new ApiResponse(200, data));
});
