function parsePagination(query = {}, { defaultLimit = 200, maxLimit = 500 } = {}) {
  let limit = Number.parseInt(query.limit, 10);
  if (!Number.isFinite(limit) || limit <= 0) {
    limit = defaultLimit;
  }
  if (limit > maxLimit) {
    limit = maxLimit;
  }
  let offset = Number.parseInt(query.offset, 10);
  if (!Number.isFinite(offset) || offset < 0) {
    offset = 0;
  }
  return { limit, offset };
}

module.exports = {
  parsePagination
};
