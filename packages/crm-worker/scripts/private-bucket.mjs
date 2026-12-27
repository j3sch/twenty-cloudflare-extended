export const verifyPrivateBucket = async (request, name) => {
  const path = `r2/buckets/${encodeURIComponent(name)}`;
  const [bucket, managed, custom] = await Promise.all([
    request(path),
    request(`${path}/domains/managed`),
    request(`${path}/domains/custom`),
  ]);
  if (bucket?.storage_class !== 'Standard')
    throw new Error('Production requires R2 Standard storage');
  if (
    managed?.enabled !== false ||
    !Array.isArray(custom?.domains) ||
    custom.domains.length
  )
    throw new Error(
      'Disable public r2.dev access and remove custom domains before deployment',
    );
};
