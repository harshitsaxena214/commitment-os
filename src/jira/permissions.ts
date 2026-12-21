import api, { route } from '@forge/api';

/**
 * True when the current user is a Jira administrator.
 * GET /rest/api/3/mypermissions?permissions=ADMINISTER (scope: read:jira-work).
 * Display conditions only hide UI; resolvers that change global state must call this.
 */
export async function currentUserIsJiraAdmin(): Promise<boolean> {
  const response = await api
    .asUser()
    .requestJira(route`/rest/api/3/mypermissions?permissions=${'ADMINISTER'}`, {
      headers: { Accept: 'application/json' },
    });
  if (!response.ok) return false;
  const body = (await response.json()) as {
    permissions?: { ADMINISTER?: { havePermission?: boolean } };
  };
  return body.permissions?.ADMINISTER?.havePermission === true;
}
