import { IDeskproClient } from "@deskpro/app-sdk";
import { installedRequest } from "../../src/api/api";

const TOKEN_URL = "__salesforce_instance_url__/services/oauth2/token";
const CONTACT_URL = "__salesforce_instance_url__/services/data/v55.0/sobjects/Contact";

const jsonResponse = (status: number, body: unknown) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const unauthorised = () => jsonResponse(401, [{ message: "Session expired or invalid" }]);

const makeClient = () => {
  const setState = jest.fn().mockResolvedValue({ isSuccess: true, errors: [] });
  const client = { setState } satisfies Partial<IDeskproClient>;

  return { setState, client: client as unknown as IDeskproClient };
};

describe("installedRequest", () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock;
  });

  test.each([
    ["rejects the refresh token", { error: "invalid_grant", error_description: "expired access/refresh token" }],
    ["does not recognise the refresh token", { error: "unknown_error", error_description: "retry your request" }],
  ])("throws a sign-in error and stores no token when Salesforce %s", async (_name, body) => {
    const { client, setState } = makeClient();

    fetchMock.mockResolvedValueOnce(unauthorised()).mockResolvedValueOnce(jsonResponse(400, body));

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
});
