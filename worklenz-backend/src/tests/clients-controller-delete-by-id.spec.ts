jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
  },
}));

jest.mock("../services/token-service", () => ({
  __esModule: true,
  default: {},
}));

jest.mock("../shared/email", () => ({
  __esModule: true,
  sendEmail: jest.fn(),
  sendEmailEnhanced: jest.fn(),
  EmailRequest: jest.fn(),
}));

jest.mock("../shared/email-templates", () => ({
  __esModule: true,
  sendNewSubscriberNotification: jest.fn(),
}));

jest.mock("../shared/email-notifications", () => ({
  __esModule: true,
  sendClientPortalRequestCommentNotification: jest.fn(),
}));

jest.mock("../shared/storage", () => ({
  __esModule: true,
  uploadBase64: jest.fn(),
  deleteObject: jest.fn(),
  getClientPortalStorageKey: jest.fn(),
}));

jest.mock("../cron_jobs/helpers", () => ({
  __esModule: true,
  getClientPortalBaseUrl: jest.fn(),
}));

jest.mock("../shared/io", () => ({
  __esModule: true,
  IO: {},
}));

import db from "../config/db";
import ClientsController from "../controllers/clients-controller";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;

const request = () => createMockRequest({ params: { id: "client-1" }, user: { id: "u1", team_id: "team-1" } });

describe("ClientsController.deleteById (Settings > Clients)", () => {
  beforeEach(() => {
    mockedQuery.mockReset();
  });

  it("refuses to hard-delete a client that is part of the Client Portal, and deletes nothing", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([{ in_portal: true }]));
    const res = createMockResponse();

    await ClientsController.deleteById(request(), res);

    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ done: false, body: { code: "PORTAL_CLIENT" } });
    expect(res.body.message).toMatch(/Client Portal > Clients/);
    // Only the footprint check ran: a bare DELETE would cascade away users, approvals and discussions.
    expect(mockedQuery).toHaveBeenCalledTimes(1);
    expect(String(mockedQuery.mock.calls[0][0])).not.toMatch(/DELETE FROM clients/);
  });

  it("scopes the footprint check and the trash move to the caller's own team", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ in_portal: false }]))
      .mockResolvedValueOnce(createQueryResult([{ id: "client-1" }]));

    await ClientsController.deleteById(request(), createMockResponse());

    expect(mockedQuery.mock.calls[0][1]).toEqual(["client-1", "team-1"]);
    expect(mockedQuery.mock.calls[1][1]).toEqual(["client-1", "team-1", "u1"]);
  });

  it("moves a plain project client to the trash (soft delete) instead of deleting the row", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ in_portal: false }]))
      .mockResolvedValueOnce(createQueryResult([{ id: "client-1" }]));
    const res = createMockResponse();

    await ClientsController.deleteById(request(), res);

    expect(res.statusCode).toBe(200);
    expect(res.body.done).toBe(true);
    expect(String(mockedQuery.mock.calls[1][0])).toMatch(/UPDATE clients SET deleted_at = NOW\(\), deleted_by = \$3/);
    expect(String(mockedQuery.mock.calls[1][0])).not.toMatch(/DELETE FROM clients/);
  });

  it("answers 404 when the client does not exist or is already in the trash", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([{ in_portal: false }])).mockResolvedValueOnce(createQueryResult([]));
    const res = createMockResponse();

    await ClientsController.deleteById(request(), res);

    expect(res.statusCode).toBe(404);
    expect(res.body.done).toBe(false);
  });
});
