import db from "../../config/db";
import { IPassportSession } from "../../interfaces/passport-session";
import { ACCESS_TOKEN_PREFIX, REFRESH_TOKEN_PREFIX, generateToken, hashToken } from "../../mcp/tokens";
import { IMcpAuth } from "../../mcp/types";

/** The assistant's own MCP client: internal, never offered for OAuth (its redirect URI cannot be used). */
export const ASSISTANT_CLIENT_ID = "worklenz-in-app-assistant";
export const ASSISTANT_CLIENT_NAME = "Worklenz Assistant";
const ACCESS_TOKEN_SECONDS = 15 * 60;

/**
 * A short-lived MCP token for the signed-in person, on an internal connection of their own. The
 * assistant's tools call the Worklenz API with it, so every read and change goes through that
 * person's permissions and is audited under their name (as the "Worklenz Assistant" client).
 */
export async function assistantAccess(user: IPassportSession): Promise<{ auth: IMcpAuth; token: string }> {
  if (!user.id || !user.team_id || !user.organization_id) throw new Error("The session has no workspace.");
  const client = await db.query(
    `INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris)
     VALUES ($1, $2, ARRAY['urn:worklenz:in-app'])
     ON CONFLICT (client_id) DO UPDATE SET client_name = EXCLUDED.client_name
     RETURNING id`,
    [ASSISTANT_CLIENT_ID, ASSISTANT_CLIENT_NAME]
  );
  const clientId: string = client.rows[0].id;
  const token = generateToken(ACCESS_TOKEN_PREFIX);

  const updated = await db.query(
    `UPDATE mcp_connections
        SET access_token_hash = $4,
            access_token_expires_at = NOW() + make_interval(secs => $5::double precision),
            scopes = ARRAY['read', 'write']::TEXT[]
      WHERE client_id = $1 AND user_id = $2 AND team_id = $3 AND revoked_at IS NULL
      RETURNING id`,
    [clientId, user.id, user.team_id, hashToken(token), ACCESS_TOKEN_SECONDS]
  );
  let connectionId: string | undefined = updated.rows[0]?.id;
  if (!connectionId) {
    const inserted = await db.query(
      `INSERT INTO mcp_connections
         (client_id, user_id, team_id, organization_id, scopes, access_token_hash, access_token_expires_at,
          refresh_token_hash, refresh_token_expires_at)
       VALUES ($1, $2, $3, $4, ARRAY['read', 'write']::TEXT[], $5,
               NOW() + make_interval(secs => $6::double precision), $7, NOW() + INTERVAL '10 years')
       RETURNING id`,
      [
        clientId, user.id, user.team_id, user.organization_id, hashToken(token), ACCESS_TOKEN_SECONDS,
        // Never handed out: the assistant gets a fresh access token on every request instead.
        hashToken(generateToken(REFRESH_TOKEN_PREFIX)),
      ]
    );
    connectionId = inserted.rows[0].id as string;
  }
  return {
    token,
    auth: {
      connectionId,
      userId: user.id,
      teamId: user.team_id,
      organizationId: user.organization_id,
      scopes: ["read", "write"],
      clientName: ASSISTANT_CLIENT_NAME,
    },
  };
}
