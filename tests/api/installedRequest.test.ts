import { IDeskproClient } from "@deskpro/app-sdk";
import { installedRequest } from "../../src/api/api";

const TOKEN_URL = "__salesforce_instance_url__/services/oauth2/token";
const CONTACT_URL = "__salesforce_instance_url__/services/data/v55.0/sobjects/Contact";
const SETTING_REFRESH_TOKEN = `refresh_token=__global_access_token.json("[refreshToken]")__`;
const STATE_REFRESH_TOKEN = "refresh_token=[[oauth/global/refreshtoken]]";

const jsonResponse = (status: number, body: unknown) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const unauthorised = () => jsonResponse(401, [{ message: "Session expired or invalid" }]);
const invalidGrant = () =>
  jsonResponse(400, { error: "invalid_grant", error_description: "expired access/refresh token" });

const makeClient = (hasRotatedRefreshToken = false) => {
  const setState = jest.fn().mockResolvedValue({ isSuccess: true, errors: [] });
  const deleteState = jest.fn().mockResolvedValue(true);
  const getState = jest
    .fn()
    .mockResolvedValue(
      hasRotatedRefreshToken ? [{ name: "oauth/global/refreshtoken_rotated", data: true }] : []
    );
  const client = { setState, deleteState, getState } satisfies Partial<IDeskproClient>;

  return { setState, deleteState, client: client as unknown as IDeskproClient };
};

const refreshCalls = (fetchMock: jest.Mock) =>
  fetchMock.mock.calls.filter(([url]) => url === TOKEN_URL).map(([, options]) => options.body);

describe("installedRequest", () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock;
  });

  test("throws a sign-in error and stores no token when Salesforce rejects the refresh token", async () => {
    const { client, setState } = makeClient();

    fetchMock.mockResolvedValueOnce(unauthorised()).mockResolvedValueOnce(invalidGrant());

    await expect(installedRequest(client, "/services/data/v55.0/sobjects/Contact", "GET")).rejects.toThrow(
      /sign in to Salesforce again/i
    );
    expect(setState).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("reports the Salesforce response when the refresh fails for another reason", async () => {
    const { client, setState } = makeClient();

    fetchMock
      .mockResolvedValueOnce(unauthorised())
      .mockResolvedValueOnce(jsonResponse(503, { error: "temporarily_unavailable" }));

    const request = installedRequest(client, "/services/data/v55.0/sobjects/Contact", "GET");

    await expect(request).rejects.toThrow(/503/);
    await expect(request).rejects.toThrow(/temporarily_unavailable/);
    await expect(request).rejects.not.toThrow(/sign in to Salesforce again/i);
    expect(setState).not.toHaveBeenCalled();
  });

  test("stores the refreshed token and retries the original URL", async () => {
    const { client, setState } = makeClient();

    fetchMock
      .mockResolvedValueOnce(unauthorised())
      .mockResolvedValueOnce(jsonResponse(200, { access_token: "new-access-token" }))
      .mockResolvedValueOnce(jsonResponse(200, { Id: "003" }));

    await expect(installedRequest(client, "/services/data/v55.0/sobjects/Contact", "GET")).resolves.toEqual({
      Id: "003",
    });

    expect(setState).toHaveBeenCalledWith("oauth/global/accesstoken", "new-access-token", { backend: true });
    expect(setState).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(CONTACT_URL);
    expect(fetchMock.mock.calls[2][0]).toBe(CONTACT_URL);
  });

  test("keeps a rotated refresh token for the next refresh", async () => {
    const { client, setState } = makeClient();

    fetchMock
      .mockResolvedValueOnce(unauthorised())
      .mockResolvedValueOnce(jsonResponse(200, { access_token: "new-access-token", refresh_token: "rotated" }))
      .mockResolvedValueOnce(jsonResponse(200, { Id: "003" }));

    await installedRequest(client, "/services/data/v55.0/sobjects/Contact", "GET");

    expect(setState).toHaveBeenCalledWith("oauth/global/refreshtoken", "rotated", { backend: true });
    expect(setState).toHaveBeenCalledWith("oauth/global/refreshtoken_rotated", true);
  });

  test("refreshes with the rotated refresh token once one has been stored", async () => {
    const { client } = makeClient(true);

    fetchMock
      .mockResolvedValueOnce(unauthorised())
      .mockResolvedValueOnce(jsonResponse(200, { access_token: "new-access-token", refresh_token: "rotated-2" }))
      .mockResolvedValueOnce(jsonResponse(200, { Id: "003" }));

    await installedRequest(client, "/services/data/v55.0/sobjects/Contact", "GET");

    const bodies = refreshCalls(fetchMock);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain(STATE_REFRESH_TOKEN);
  });

  test("falls back to the admin's refresh token when the rotated one is rejected", async () => {
    const { client, setState, deleteState } = makeClient(true);

    fetchMock
      .mockResolvedValueOnce(unauthorised())
      .mockResolvedValueOnce(invalidGrant())
      .mockResolvedValueOnce(jsonResponse(200, { access_token: "new-access-token" }))
      .mockResolvedValueOnce(jsonResponse(200, { Id: "003" }));

    await expect(installedRequest(client, "/services/data/v55.0/sobjects/Contact", "GET")).resolves.toEqual({
      Id: "003",
    });

    const bodies = refreshCalls(fetchMock);
    expect(bodies[0]).toContain(STATE_REFRESH_TOKEN);
    expect(bodies[1]).toContain(SETTING_REFRESH_TOKEN);
    expect(setState).toHaveBeenCalledWith("oauth/global/accesstoken", "new-access-token", { backend: true });
    expect(deleteState).toHaveBeenCalledWith("oauth/global/refreshtoken_rotated");
  });

  test("shares one refresh between requests that fail at the same time", async () => {
    const { client } = makeClient();
    let contactCalls = 0;

    fetchMock.mockImplementation(async (url: string) => {
      if (url === TOKEN_URL) {
        return jsonResponse(200, { access_token: "new-access-token", refresh_token: "rotated" });
      }

      contactCalls += 1;

      return contactCalls <= 2 ? unauthorised() : jsonResponse(200, { Id: "003" });
    });

    await Promise.all([
      installedRequest(client, "/services/data/v55.0/sobjects/Contact", "GET"),
      installedRequest(client, "/services/data/v55.0/sobjects/Contact", "GET"),
    ]);

    expect(refreshCalls(fetchMock)).toHaveLength(1);
  });
});
