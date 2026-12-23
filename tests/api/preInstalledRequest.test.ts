import { IDeskproClient } from "@deskpro/app-sdk";
import { getMePreInstalled, SignInRejectedError } from "../../src/api/preInstallationApi";
import { Settings } from "../../src/types";

const fetchMock = jest.fn();

jest.mock("@deskpro/app-sdk", () => ({
  adminGenericProxyFetch: async () => fetchMock,
}));

const settings: Settings = {
  client_key: "test-client-key",
  client_secret: "test-client-secret",
  salesforce_instance_url: "https://example.my.salesforce.com",
  global_access_token: JSON.stringify({ accessToken: "old-access", refreshToken: "old-refresh" }),
};

const response = (status: number, body: unknown) => ({
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

const unauthorised = () => response(401, [{ errorCode: "INVALID_SESSION_ID" }]);

const makeClient = () => {
  const setSetting = jest.fn().mockResolvedValue(undefined);
  const setAdminSetting = jest.fn();
  const client = { setSetting, setAdminSetting } satisfies Partial<IDeskproClient>;

  return { setSetting, setAdminSetting, client: client as unknown as IDeskproClient };
};

describe("getMePreInstalled", () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  test.each([
    ["keeps the saved refresh token when none is returned", {}, "old-refresh"],
    ["saves a returned refresh token", { refresh_token: "new-refresh" }, "new-refresh"],
  ])("%s", async (_name, extra, refreshToken) => {
    const { client, setSetting, setAdminSetting } = makeClient();
    fetchMock
      .mockResolvedValueOnce(unauthorised())
      .mockResolvedValueOnce(response(200, { access_token: "new-access", ...extra }))
      .mockResolvedValueOnce(response(200, { name: "Test Admin" }));

    await expect(getMePreInstalled(client, settings)).resolves.toEqual({ name: "Test Admin" });

    const saved = JSON.stringify({ accessToken: "new-access", refreshToken });
    expect(setSetting).toHaveBeenCalledWith("global_access_token", saved);
    expect(setAdminSetting).toHaveBeenCalledWith(saved);
  });

  test.each(["invalid_grant", "unknown_error"])("reports a rejected sign-in and saves nothing on %s", async (error) => {
    const { client, setSetting, setAdminSetting } = makeClient();
    fetchMock
      .mockResolvedValueOnce(unauthorised())
      .mockResolvedValueOnce(response(400, { error }));

    await expect(getMePreInstalled(client, settings)).rejects.toBeInstanceOf(SignInRejectedError);
    expect(setSetting).not.toHaveBeenCalled();
    expect(setAdminSetting).not.toHaveBeenCalled();
  });

  test.each([
    ["the request", [response(503, { errorCode: "SERVER_UNAVAILABLE" })]],
    ["the token refresh", [unauthorised(), response(503, { error: "temporarily_unavailable" })]],
    ["the token refresh, with an unknown error,", [unauthorised(), response(503, { error: "unknown_error" })]],
  ])("does not report a rejected sign-in when %s hits an outage", async (_name, responses) => {
    const { client, setSetting, setAdminSetting } = makeClient();
    responses.forEach((item) => fetchMock.mockResolvedValueOnce(item));

    const error = await getMePreInstalled(client, settings).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(SignInRejectedError);
    expect(setSetting).not.toHaveBeenCalled();
    expect(setAdminSetting).not.toHaveBeenCalled();
  });
});
