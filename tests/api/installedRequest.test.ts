import { IDeskproClient } from "@deskpro/app-sdk";
import { installedRequest } from "../../src/api/api";

const jsonResponse = (status: number, body: unknown) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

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

  test("throws a sign-in error and stores no token when the refresh is rejected", async () => {
    const { client, setState } = makeClient();

    fetchMock
      .mockResolvedValueOnce(jsonResponse(401, [{ message: "Session expired or invalid" }]))
      .mockResolvedValueOnce(
        jsonResponse(400, { error: "invalid_grant", error_description: "expired access/refresh token" })
      );

    await expect(installedRequest(client, "/services/data/v55.0/sobjects/Contact", "GET")).rejects.toThrow(
      /sign in to Salesforce again/i
    );
    expect(setState).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("throws a sign-in error and stores no token when the refresh returns no access token", async () => {
    const { client, setState } = makeClient();

    fetchMock
      .mockResolvedValueOnce(jsonResponse(401, [{ message: "Session expired or invalid" }]))
      .mockResolvedValueOnce(jsonResponse(200, {}));

    await expect(installedRequest(client, "/services/data/v55.0/sobjects/Contact", "GET")).rejects.toThrow(
      /sign in to Salesforce again/i
    );
    expect(setState).not.toHaveBeenCalled();
  });

  test("stores the refreshed token and retries the original URL", async () => {
    const { client, setState } = makeClient();

    fetchMock
      .mockResolvedValueOnce(jsonResponse(401, [{ message: "Session expired or invalid" }]))
      .mockResolvedValueOnce(jsonResponse(200, { access_token: "new-access-token" }))
      .mockResolvedValueOnce(jsonResponse(200, { Id: "003" }));

    await expect(installedRequest(client, "/services/data/v55.0/sobjects/Contact", "GET")).resolves.toEqual({
      Id: "003",
    });

    expect(setState).toHaveBeenCalledWith("oauth/global/accesstoken", "new-access-token", { backend: true });
    expect(fetchMock.mock.calls[0][0]).toBe("__salesforce_instance_url__/services/data/v55.0/sobjects/Contact");
    expect(fetchMock.mock.calls[2][0]).toBe("__salesforce_instance_url__/services/data/v55.0/sobjects/Contact");
  });
});
