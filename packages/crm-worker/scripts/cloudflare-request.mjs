const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
export const request = async (path, method = 'GET', body) => {
  if (!accountId || !apiToken)
    throw new Error('Missing Cloudflare credentials');
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/${path}`,
    {
      method,
      headers: {
        authorization: `Bearer ${apiToken}`,
        'content-type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    },
  );
  const result = await response.json();
  if (!response.ok || !result.success)
    throw new Error(`${method} ${path}: ${JSON.stringify(result.errors)}`);
  return result.result;
};
