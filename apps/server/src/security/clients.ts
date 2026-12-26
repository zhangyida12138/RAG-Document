export const scopes = ['spaces:read', 'documents:read', 'documents:search', 'sync:read'];
const services = ['api', 'mcp'] as const;
type Service = (typeof services)[number];

export type Client = {
  id: string;
  name: string;
  redirect: string;
  launch?: string;
  services?: Service[];
  scopes?: string[];
};

function validList(value: unknown, choices: readonly string[]) {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.length > 0 &&
      value.every((item) => choices.includes(item)) &&
      new Set(value).size === value.length)
  );
}

// Enforce registration policy both before approval and for every existing grant.
export function clientAllows(client: Client, resource: string, requested: string[]) {
  const service: Service = resource.endsWith('/mcp') ? 'mcp' : 'api';
  return (
    (client.services ?? services).includes(service) &&
    requested.length > 0 &&
    requested.every(
      (scope) =>
        scopes.includes(scope) &&
        (service !== 'mcp' || scope !== 'sync:read') &&
        (!client.scopes || client.scopes.includes(scope)),
    )
  );
}

function validUrl(value: string) {
  const url = new URL(value);
  return (
    !url.username &&
    !url.password &&
    !value.includes('#') &&
    value.length <= 1024 &&
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))
  );
}

export function registeredClients(raw?: string): Client[] {
  const clients = JSON.parse(raw || '[]');
  const ids = new Set<string>();
  if (!Array.isArray(clients)) throw Error('OAUTH_CLIENTS 应为数组');
  for (const client of clients) {
    if (
      !client ||
      typeof client.id !== 'string' ||
      !/^[a-zA-Z0-9._-]{1,80}$/.test(client.id) ||
      ids.has(client.id) ||
      typeof client.name !== 'string' ||
      !client.name.trim() ||
      !validList(client.services, services) ||
      !validList(client.scopes, scopes) ||
      typeof client.redirect !== 'string' ||
      !validUrl(client.redirect) ||
      ['code', 'state', 'error'].some((key) => new URL(client.redirect).searchParams.has(key)) ||
      (client.launch !== undefined && (typeof client.launch !== 'string' || !validUrl(client.launch)))
    ) {
      throw Error('OAUTH_CLIENTS 客户端或回调地址无效');
    }
    ids.add(client.id);
  }
  return clients;
}
