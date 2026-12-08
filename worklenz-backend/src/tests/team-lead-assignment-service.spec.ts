jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), pool: { connect: jest.fn() } },
}));

import db from "../config/db";
import {
  listProjectTeamLeads,
  listTeamLeadProjects,
  setProjectTeamLeads,
  setTeamLeadProjects,
} from "../services/team-lead-assignment-service";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;
const mockedConnect = (db as unknown as { pool: { connect: jest.Mock } }).pool.connect;

/** A pg client answering from `answers` in order (BEGIN/COMMIT/ROLLBACK answer themselves). */
const mockTransaction = (answers: unknown[]) => {
  const queue = [...answers];
  const client = {
    query: jest.fn(async (sql: string) => {
      if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)) return createQueryResult([]);
      return queue.shift() ?? createQueryResult([]);
    }),
    release: jest.fn(),
  };
  mockedConnect.mockResolvedValueOnce(client);
  return client;
};

const sqlCalls = (client: { query: jest.Mock }) => client.query.mock.calls.map(call => String(call[0]));

describe("team-lead-assignment-service", () => {
  beforeEach(() => {
    mockedQuery.mockReset();
    mockedConnect.mockReset();
  });

  describe("setProjectTeamLeads (a project can have several Team Leads)", () => {
    it("adds the newly selected Team Leads and removes the ones that were unselected, nobody else", async () => {
      const client = mockTransaction([
        createQueryResult([{ id: "p1" }]),
        createQueryResult([
          { id: "tl-a", assigned: true },
          { id: "tl-b", assigned: false },
          { id: "tl-c", assigned: true },
        ]),
        createQueryResult([]), // create_project_member for tl-b
        createQueryResult([{ id: "pm-c" }]), // lookup of tl-c membership
        createQueryResult([]), // remove_project_member
      ]);

      await expect(setProjectTeamLeads("p1", "t1", "admin", ["tl-a", "tl-b"])).resolves.toBe("ok");

      const created = client.query.mock.calls.filter(call => /create_project_member/.test(String(call[0])));
      expect(created).toHaveLength(1);
      expect(JSON.parse(created[0][1][0])).toMatchObject({
        team_member_id: "tl-b",
        project_id: "p1",
        team_id: "t1",
        access_level: "MEMBER",
      });
      const removed = client.query.mock.calls.filter(call => /remove_project_member/.test(String(call[0])));
      expect(removed).toHaveLength(1);
      expect(removed[0][1]).toEqual(["pm-c", "admin", "t1"]);
    });

    it("rejects a selection that includes someone who is not a Team Lead of this team, and changes nothing", async () => {
      const client = mockTransaction([
        createQueryResult([{ id: "p1" }]),
        createQueryResult([{ id: "tl-a", assigned: false }]),
      ]);

      await expect(setProjectTeamLeads("p1", "t1", "admin", ["tl-a", "a-plain-member"])).resolves.toBe("invalid");
      expect(sqlCalls(client).some(sql => /create_project_member|remove_project_member/.test(sql))).toBe(false);
    });

    it("answers not_found for a project of another team or one in the trash", async () => {
      mockTransaction([createQueryResult([])]);
      await expect(setProjectTeamLeads("p1", "t1", "admin", [])).resolves.toBe("not_found");
    });

    it("rejects a body that is not a list of ids", async () => {
      await expect(setProjectTeamLeads("p1", "t1", "admin", "tl-a")).resolves.toBe("invalid");
      await expect(setProjectTeamLeads("p1", "t1", "admin", [1, 2])).resolves.toBe("invalid");
      expect(mockedConnect).not.toHaveBeenCalled();
    });
  });

  describe("setTeamLeadProjects (a Team Lead can have several projects)", () => {
    it("assigns the selected projects and unassigns the rest", async () => {
      const client = mockTransaction([
        createQueryResult([{ "?column?": 1 }]),
        createQueryResult([
          { id: "p1", assigned: true },
          { id: "p2", assigned: false },
          { id: "p3", assigned: true },
        ]),
        createQueryResult([]), // create for p2
        createQueryResult([{ id: "pm-3" }]), // membership lookup for p3
        createQueryResult([]), // remove p3
      ]);

      await expect(setTeamLeadProjects("tl-a", "t1", "admin", ["p1", "p2"])).resolves.toBe("ok");

      const created = client.query.mock.calls.filter(call => /create_project_member/.test(String(call[0])));
      expect(created.map(call => JSON.parse(call[1][0]).project_id)).toEqual(["p2"]);
      const removed = client.query.mock.calls.filter(call => /remove_project_member/.test(String(call[0])));
      expect(removed.map(call => call[1][0])).toEqual(["pm-3"]);
    });

    it("refuses to assign projects to someone who is not a Team Lead", async () => {
      mockTransaction([createQueryResult([])]);
      await expect(setTeamLeadProjects("member", "t1", "admin", ["p1"])).resolves.toBe("not_found");
    });

    it("rejects a project that does not belong to the team", async () => {
      mockTransaction([createQueryResult([{ x: 1 }]), createQueryResult([{ id: "p1", assigned: false }])]);
      await expect(setTeamLeadProjects("tl-a", "t1", "admin", ["p1", "foreign"])).resolves.toBe("invalid");
    });
  });

  describe("lists", () => {
    it("returns null for a project outside the team and for a member who is not a Team Lead", async () => {
      mockedQuery.mockResolvedValue(createQueryResult([]));
      await expect(listProjectTeamLeads("p1", "t1")).resolves.toBeNull();
      await expect(listTeamLeadProjects("member", "t1")).resolves.toBeNull();
    });

    it("flags which Team Leads are assigned", async () => {
      mockedQuery
        .mockResolvedValueOnce(createQueryResult([{ x: 1 }]))
        .mockResolvedValueOnce(createQueryResult([{ id: "tl-a", name: "Sara", assigned: true }]));
      await expect(listProjectTeamLeads("p1", "t1")).resolves.toEqual([{ id: "tl-a", name: "Sara", assigned: true }]);
      expect(String(mockedQuery.mock.calls[1][0])).toContain("r.name = $3");
    });
  });
});
