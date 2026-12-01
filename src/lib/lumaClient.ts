/**
 * A small client for the Luma public API (https://docs.luma.com).
 *
 * Luma API access needs a Luma Plus calendar. Each API key belongs to one
 * calendar, so every chapter listed in LUMA_CHAPTER_IDS publishes to the
 * calendar that owns LUMA_API_KEY.
 */

const DEFAULT_LUMA_API_BASE_URL = 'https://public-api.luma.com';
const LUMA_REQUEST_TIMEOUT_MS = 10_000;
const LUMA_GUEST_PAGE_SIZE = 100;

export type LumaConfig = {
  apiKey: string;
  webhookSecret: string | null;
  baseUrl: string;
  chapterIds: ReadonlySet<string>;
};

/**
 * Reads the Luma settings. Returns null when the integration is off: no API key,
 * or no chapter opted in.
 */
export function getLumaConfig(
  env: Record<string, string | undefined> = process.env
): LumaConfig | null {
  const apiKey = env.LUMA_API_KEY?.trim();
  const chapterIds = new Set(
    (env.LUMA_CHAPTER_IDS ?? '')
      .split(',')
      .map(value => value.trim())
      .filter(Boolean)
  );
  if (!apiKey || chapterIds.size === 0) return null;

  return {
    apiKey,
    webhookSecret: env.LUMA_WEBHOOK_SECRET?.trim() || null,
    baseUrl: (
      env.LUMA_API_BASE_URL?.trim() || DEFAULT_LUMA_API_BASE_URL
    ).replace(/\/+$/, ''),
    chapterIds,
  };
}

export class LumaApiError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
    readonly responseBody: string
  ) {
    super(
      `Luma API ${path} failed with ${status}: ${responseBody.slice(0, 300)}`
    );
    this.name = 'LumaApiError';
  }
}

export type LumaApprovalStatus =
  | 'approved'
  | 'session'
  | 'pending_approval'
  | 'invited'
  | 'declined'
  | 'waitlist';

/** The statuses Luma accepts from POST /v1/events/guests/update-status. */
export type LumaSettableApprovalStatus =
  | 'approved'
  | 'declined'
  | 'pending_approval'
  | 'waitlist';

export type LumaRegistrationAnswer = {
  label?: string | null;
  question_id?: string | null;
  question_type?: string | null;
  value?: unknown;
};

/** The guest fields Sundai reads. Webhook and list payloads share them. */
export type LumaGuest = {
  id: string;
  user_email: string;
  user_name?: string | null;
  user_first_name?: string | null;
  user_last_name?: string | null;
  phone_number?: string | null;
  approval_status: LumaApprovalStatus;
  registered_at?: string | null;
  registration_answers?: LumaRegistrationAnswer[] | null;
};

export type LumaRegistrationQuestion = {
  id: string;
  label: string;
  required: boolean;
  question_type: string;
  multiline?: boolean;
  options?: string[];
  multiple?: boolean;
};

export type LumaGeoAddress = { type: 'manual'; address: string };

/** Event fields Sundai sends on create and update. */
export type LumaEventFields = {
  name: string;
  start_at: string;
  end_at?: string;
  timezone: string;
  description_md: string;
  visibility: 'public' | 'private';
  registration_open: boolean;
  geo_address_json?: LumaGeoAddress | null;
  location_visibility?: 'public' | 'guests-only';
  meeting_url?: string | null;
  cover_url?: string;
  show_guest_list: boolean;
  name_requirement: 'full-name';
  phone_number_requirement: 'optional' | 'required';
  confirmation_email_md: string;
  pending_approval_email_md: string;
  declined_email_md: string;
  registration_questions?: LumaRegistrationQuestion[];
};

export type LumaTicketTypeCreate = {
  name: string;
  type: 'free';
  require_approval: boolean;
};

export type LumaTicketType = {
  id: string;
  name?: string;
  type?: string;
  require_approval?: boolean;
  is_hidden?: boolean;
};

export type LumaEventDetail = {
  id: string;
  url?: string | null;
};

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type LumaClient = ReturnType<typeof createLumaClient>;

export function createLumaClient(
  config: Pick<LumaConfig, 'apiKey' | 'baseUrl'>,
  fetchImpl: FetchLike = fetch
) {
  async function request<T>(
    method: 'GET' | 'POST',
    path: string,
    options: {
      query?: Record<string, string | number | undefined>;
      body?: unknown;
    } = {}
  ): Promise<T> {
    const url = new URL(`${config.baseUrl}${path}`);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    const response = await fetchImpl(url.toString(), {
      method,
      headers: {
        accept: 'application/json',
        'x-luma-api-key': config.apiKey,
        ...(options.body !== undefined && {
          'content-type': 'application/json',
        }),
      },
      ...(options.body !== undefined && {
        body: JSON.stringify(options.body),
      }),
      signal: AbortSignal.timeout(LUMA_REQUEST_TIMEOUT_MS),
    });
    const text = await response.text();
    if (!response.ok) throw new LumaApiError(response.status, path, text);
    return (text ? JSON.parse(text) : {}) as T;
  }

  return {
    createEvent(fields: LumaEventFields, ticketTypes: LumaTicketTypeCreate[]) {
      return request<{ id: string }>('POST', '/v1/events/create', {
        body: { ...fields, ticket_types: ticketTypes },
      });
    },

    updateEvent(
      lumaEventId: string,
      fields: Partial<LumaEventFields>,
      options: { suppressEmail: boolean }
    ) {
      return request<Record<string, never>>('POST', '/v1/events/update', {
        body: {
          event_id: lumaEventId,
          ...fields,
          suppress_email: options.suppressEmail,
        },
      });
    },

    getEvent(lumaEventId: string) {
      return request<LumaEventDetail>('GET', '/v1/events/get', {
        query: { event_id: lumaEventId },
      });
    },

    async listTicketTypes(lumaEventId: string) {
      const result = await request<{ entries: LumaTicketType[] }>(
        'GET',
        '/v1/events/ticket-types/list',
        { query: { event_id: lumaEventId } }
      );
      return result.entries ?? [];
    },

    updateTicketType(
      ticketTypeId: string,
      fields: Pick<LumaTicketType, 'require_approval'>
    ) {
      return request<LumaTicketType>('POST', '/v1/events/ticket-types/update', {
        body: { event_ticket_type_id: ticketTypeId, ...fields },
      });
    },

    /** Reads every guest of an event, following Luma's pagination cursor. */
    async listAllGuests(lumaEventId: string): Promise<LumaGuest[]> {
      const guests: LumaGuest[] = [];
      let cursor: string | undefined;
      do {
        const page = await request<{
          entries: LumaGuest[];
          has_more: boolean;
          next_cursor?: string | null;
        }>('GET', '/v1/events/guests/list', {
          query: {
            event_id: lumaEventId,
            pagination_limit: LUMA_GUEST_PAGE_SIZE,
            pagination_cursor: cursor,
          },
        });
        guests.push(...(page.entries ?? []));
        cursor = page.has_more ? (page.next_cursor ?? undefined) : undefined;
      } while (cursor);
      return guests;
    },

    updateGuestStatus(input: {
      lumaEventId: string;
      lumaGuestId: string;
      status: LumaSettableApprovalStatus;
      sendEmail: boolean;
      message?: string | null;
    }) {
      return request<Record<string, never>>(
        'POST',
        '/v1/events/guests/update-status',
        {
          body: {
            event_id: input.lumaEventId,
            guest_id: input.lumaGuestId,
            status: input.status,
            send_email: input.sendEmail,
            // Luma rejects a message when send_email is false.
            ...(input.sendEmail && input.message
              ? { message: input.message }
              : {}),
          },
        }
      );
    },

    /**
     * Copies an image into Luma's CDN. Luma only accepts cover images hosted
     * on images.lumacdn.com.
     */
    async uploadImage(image: {
      bytes: ArrayBuffer;
      contentType: 'image/jpeg' | 'image/png';
    }) {
      const target = await request<{ upload_url: string; file_url: string }>(
        'POST',
        '/v1/images/create-upload-url',
        { body: { content_type: image.contentType } }
      );
      const upload = await fetchImpl(target.upload_url, {
        method: 'PUT',
        headers: { 'content-type': image.contentType },
        body: image.bytes,
        signal: AbortSignal.timeout(LUMA_REQUEST_TIMEOUT_MS),
      });
      if (!upload.ok) {
        throw new LumaApiError(
          upload.status,
          'image upload',
          await upload.text()
        );
      }
      return target.file_url;
    },
  };
}
