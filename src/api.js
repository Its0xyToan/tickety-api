import { randomUUID } from "node:crypto";

const BASE_URL = "https://tickety.top/api/v1";

/** Answers that mean no ticket was opened yet, so the same request can be sent again. */
const RETRYABLE = new Set(["bot_unavailable", "ticket_pending"]);

export class TicketyApiError extends Error {
  /**
   * @param {number} status
   * @param {{ code?: string, message?: string }} error
   * @param {Headers} headers
   */
  constructor(status, error, headers) {
    super(error.message ?? `Tickety answered ${status}`);
    this.name = "TicketyApiError";
    this.status = status;
    this.code = error.code ?? "unknown";
    const retryAfter = Number(headers.get("retry-after"));
    this.retryAfter = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null;
  }
}

/**
 * Client for the Tickety REST API (https://tickety.top/docs/api/tickets).
 * @type {import("./index.d.ts").TicketyApi}
 */
export default class TicketyApi {
  /**
   * @param {import("./index.d.ts").ApiConfig} config
   * @throws {Error} If the required key parameter is missing
   */
  constructor(config) {
    if (!config?.key) {
      throw new Error("The 'key' parameter is required in the configuration");
    }
    this.key = config.key;
    this.baseUrl = (config.baseUrl ?? BASE_URL).replace(/\/$/, "");
  }

  async request(method, path, { query, body, headers } = {}) {
    const url = new URL(this.baseUrl + path);
    for (const [name, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== null) url.searchParams.set(name, String(value));
    }

    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${this.key}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new TicketyApiError(response.status, data.error ?? {}, response.headers);
    return { data, headers: response.headers };
  }

  async getPanels() {
    const { data } = await this.request("GET", "/ticket-panels");
    return data.panels;
  }

  /**
   * Opens a ticket. Every attempt sends the same Idempotency-Key, so retrying never opens a second ticket.
   */
  async createTicket({ panelId, userId, answers }, { idempotencyKey = randomUUID(), retries = 2 } = {}) {
    for (let attempt = 0; ; attempt++) {
      try {
        const { data, headers } = await this.request("POST", "/tickets", {
          body: { panelId, userId, answers },
          headers: { "Idempotency-Key": idempotencyKey },
        });
        return {
          ticket: data.ticket,
          supportHours: data.supportHours,
          replayed: headers.get("idempotent-replayed") === "true",
        };
      } catch (error) {
        // A network error may have lost an answer, and these codes say nothing was opened yet.
        const retryable = !(error instanceof TicketyApiError) || RETRYABLE.has(error.code);
        if (!retryable || attempt >= retries) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
      }
    }
  }

  async getTickets(filters = {}) {
    const { data } = await this.request("GET", "/tickets", { query: filters });
    return data.tickets;
  }

  async getTicket(ticketId) {
    const { data } = await this.request("GET", `/tickets/${encodeURIComponent(ticketId)}`);
    return data.ticket;
  }

  async closeTicket(ticketId, reason) {
    const { data } = await this.request("POST", `/tickets/${encodeURIComponent(ticketId)}/close`, {
      body: reason ? { reason } : {},
    });
    return data.ticket;
  }
}
