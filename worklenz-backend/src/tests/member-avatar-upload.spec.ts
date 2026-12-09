import AttachmentController from "../controllers/attachment-controller";
import db from "../config/db";
import { uploadBuffer } from "../shared/storage";
import { isSelfHostedDeployment } from "../shared/deployment-mode";
import { createMockRequest, createMockResponse } from "./utils/express-mock";

jest.mock("../config/db", () => ({ query: jest.fn() }));
jest.mock("../shared/storage", () => ({
  ...jest.requireActual("../shared/storage"),
  uploadBuffer: jest.fn(),
}));
jest.mock("../shared/deployment-mode", () => ({ isSelfHostedDeployment: jest.fn() }));

const mockQuery = db.query as jest.Mock;
const mockUpload = uploadBuffer as jest.Mock;
const mockSelfHosted = isSelfHostedDeployment as jest.Mock;

const request = () =>
  createMockRequest({
    user: { id: "admin-1", team_id: "team-1" },
    params: { id: "member-1" },
    body: { type: "webp", buffer: Buffer.from("x") },
  });

describe("AttachmentController.createMemberAvatarAttachment", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSelfHosted.mockReturnValue(true);
  });

  it("is refused on a multi-tenant deployment", async () => {
    mockSelfHosted.mockReturnValue(false);
    const res = createMockResponse();
    await AttachmentController.createMemberAvatarAttachment(request(), res);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("only finds members of the admin's own team", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = createMockResponse();
    await AttachmentController.createMemberAvatarAttachment(request(), res);
    expect(mockQuery.mock.calls[0][1]).toEqual(["member-1", "team-1"]);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it("does nothing for a member who has not accepted the invitation", async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ user_id: null }] });
    const res = createMockResponse();
    await AttachmentController.createMemberAvatarAttachment(request(), res);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(res.send.mock.calls[0][0].done).toBe(false);
  });

  it("stores the photo on the member's user", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ user_id: "user-9" }] })
      .mockResolvedValueOnce({ rows: [{ avatar_url: "https://files/avatars/user-9.webp?v=ab", updated_at: "now" }] });
    mockUpload.mockResolvedValueOnce("https://files/avatars/user-9.webp");
    const res = createMockResponse();
    await AttachmentController.createMemberAvatarAttachment(request(), res);
    expect(mockUpload.mock.calls[0][2]).toContain("user-9.webp");
    expect(mockQuery.mock.calls[1][1][0]).toBe("user-9");
    expect(res.send.mock.calls[0][0].done).toBe(true);
  });
});
