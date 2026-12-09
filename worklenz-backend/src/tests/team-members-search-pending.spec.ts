import TeamMembersController, {
  PENDING_AWARE_EMAIL_EXPR,
  PENDING_AWARE_NAME_EXPR,
} from "../controllers/team-members-controller";
import db from "../config/db";
import { createMockRequest, createMockResponse } from "./utils/express-mock";

jest.mock("../config/db", () => ({ query: jest.fn(), pool: { connect: jest.fn() } }));

const mockQuery = db.query as jest.Mock;

describe("TeamMembersController.get search", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockQuery.mockResolvedValue({ rows: [{ total: 0, data: [] }] });
  });

  it("searches the invitation's name and email, so members who have not accepted yet are found", async () => {
    const req = createMockRequest({
      user: { id: "user-1", team_id: "team-1" },
      query: { search: "moali", index: "1", size: "10", all: "true" },
    });

    await TeamMembersController.get(req, createMockResponse());

    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain(`${PENDING_AWARE_NAME_EXPR} ILIKE`);
    expect(sql).toContain(`${PENDING_AWARE_EMAIL_EXPR} ILIKE`);
    expect(sql).not.toMatch(/\su\.name ILIKE/);
    expect(params[0]).toBe("team-1");
    expect(params).toContain("%moali%");
  });

  it("keeps the default order by name when no sort is asked for", async () => {
    const req = createMockRequest({
      user: { id: "user-1", team_id: "team-1" },
      query: { index: "1", size: "10" },
    });

    await TeamMembersController.get(req, createMockResponse());

    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/ORDER BY LOWER\(\(SELECT name FROM team_member_info_view[^)]*\)\) asc/i);
  });
});
