import { api, validateRef } from './source.mjs';

export const compareChanges = async (base, head, request = api) => {
  if (base === head) return { commits: 0, files: [], truncated: false };
  const touched = new Map();
  let requests = 0;
  let truncated = false;
  const collect = async (from, to) => {
    const comparison = await request('compare/' + from + '...' + to);
    requests++;
    if (comparison.status !== 'ahead')
      throw Error('Upstream history diverged. Review the baseline.');
    const { commits, files, ahead_by: count } = comparison;
    if (files.length >= 300 && requests < 24 && commits.length > 1) {
      const midpoint = validateRef(
        commits[Math.floor((commits.length - 1) / 2)].sha,
      );
      if (midpoint !== from && midpoint !== to) {
        await collect(from, midpoint);
        await collect(midpoint, to);
        return count;
      }
    }
    for (const file of files) touched.set(file.filename, file);
    if (files.length >= 300) {
      if (count !== 1) {
        truncated = true;
        return count;
      }
      for (let page = 1; ; page++) {
        if (requests >= 24) {
          truncated = true;
          break;
        }
        const response = await request(
          'commits/' + to + '?per_page=300&page=' + page,
        );
        requests++;
        for (const file of response.files) touched.set(file.filename, file);
        if (response.files.length < 300) break;
        if (page === 10) {
          truncated = true;
          break;
        }
      }
    }
    return count;
  };
  const count = await collect(base, head);
  return { commits: count, files: [...touched.values()], truncated };
};
