import { EXTERNAL_ERROR_MESSAGE } from '@/shared/constants/index.js';
import { loadRouteSuccessStatusMap } from '@/tests/helpers/route-success-status.helper.js';
import { routeResponseMap } from '@tooling/openapi/response-map/index.js';
import { routeQuerySchemaMap } from '@tooling/openapi/query-schema-map.js';
import { routeSchemaMap } from '@tooling/openapi/schema-map.js';
import {
  PARAM_NAME_TO_ENTITY,
  PUBLIC_ID_PREFIXES,
} from '@/shared/utils/identity/public-id.util.js';
import { loadCapturedRouteExamples } from '@tooling/openapi/route-examples/loader.js';

/** Sanitized request/response samples captured from real test-suite API calls. */
const capturedExamplesByRouteKey = loadCapturedRouteExamples();

/**
 * Attaches the captured live-call example for `(routeKey, statusCode)` to a
 * response object's JSON content when one exists in the committed fixture.
 */
function withCapturedExample(
  routeKey: string,
  statusCode: number | string,
  content: Record<string, unknown>,
): Record<string, unknown> {
  const captured = capturedExamplesByRouteKey[routeKey]?.responses?.[String(statusCode)];
  if (captured === undefined) {
    return content;
  }
  // OpenAPI 3.0 declares `example` and `examples` mutually exclusive on a Media Type
  // Object and enforces it as `not: { required: ['example','examples'] }`. Spreading
  // content that already carries `example` alongside `examples` produced 416 spec
  // violations. Demote the schema-derived sample into the map so neither is lost.
  const { example: generatedExample, ...contentWithoutExample } = content;
  return {
    ...contentWithoutExample,
    examples: {
      ...(generatedExample !== undefined
        ? { generated: { summary: 'Generated from the response schema', value: generatedExample } }
        : {}),
      captured: {
        summary: 'Captured from a live API call in the test suite (sanitized)',
        value: captured,
      },
    },
  };
}

/**
 * Declared happy-path status per route from the success-status registry
 * (`tooling/openapi/route-catalog/route-success-statuses.json`), re-keyed to
 * the OpenAPI `{param}` path style. The registry is runtime truth (enforced by
 * the observed-status gate), so it is authoritative over the response map's
 * `statusCode` — a unit gate keeps the two aligned.
 */
const successStatusByOpenApiKey: Record<string, number> = Object.fromEntries(
  Object.entries(loadRouteSuccessStatusMap()).map(([routeKey, statusCode]) => [
    routeKey.replace(/:([A-Za-z_]+)/g, '{$1}'),
    statusCode,
  ]),
);

const errorResponseSchema = {
  type: 'object',
  properties: {
    error: {
      type: 'object',
      properties: {
        type: {
          type: 'string',
          enum: ['request_error', 'validation_error'],
          description:
            'Possible values: request_error | validation_error — validation_error carries the per-field `errors` array',
          example: 'request_error',
        },
        code: {
          type: 'string',
          description:
            'Machine-readable snake_case error code (e.g. unauthorized, forbidden, not_found, conflict, invalid_field)',
        },
        detail: { type: 'string', description: 'Human-readable explanation of what went wrong' },
        reason: {
          type: 'string',
          description:
            'Stable snake_case sub-code on select 4xx errors — the field to branch on, never `detail`. Every 403 for a permission the caller lacks carries `missing_permission` (the route gate and the service checks alike); others: `field_permission_required`, `mfa_required`, `organization_read_only` (an organization whose paid plan has ended — its grace or its cancelled period is over; Free never ends), … (docs/reference/api/response-codes.md). Absent on 5xx.',
        },
        tries_left: {
          type: 'integer',
          description:
            'Wrong-code tries left on this code — only on `code_wrong` (the email-code sign-in). Absent otherwise.',
        },
        retry_after_seconds: {
          type: 'integer',
          description:
            'Seconds to wait before retrying — on the 429s that know the wait (`code_resend_too_soon`, `code_day_limit`), beside the `Retry-After` header. Absent otherwise.',
        },
        feature: {
          type: 'string',
          description:
            "The plan feature key a feature refusal names (one of the plan `features.feature_switches` keys) — on `plan_lacks_feature` and the feature check's `channel_lacks_feature`, `permission_not_granted`, `feature_not_offered`. Absent otherwise.",
        },
        limit: {
          type: 'integer',
          description:
            "The plan's limit a limit refusal hit — `plan_account_limit` (`channel_accounts_max`), `seat_limit_reached` (seats), `message_month_limit_reached` (`message_month_limit`). Absent otherwise.",
        },
        used: {
          type: 'integer',
          description:
            'How much of `limit` the organization uses before this write — beside `limit` on `plan_account_limit`, `seat_limit_reached` and `message_month_limit_reached`. Absent otherwise.',
        },
        grace_ends_at: {
          type: ['string', 'null'],
          format: 'date-time',
          description:
            "When write access ended — on `organization_read_only` (the dunning grace end or the cancelled plan's period end). Absent otherwise.",
        },
        upgrade_required: {
          type: 'boolean',
          description:
            '`true` when a plan change is what lifts the refusal (`plan_lacks_feature`, `plan_account_limit`, `seat_limit_reached`, `organization_read_only`); pick the plan from `GET /billing/plans` by `feature` / `limit`. Absent otherwise.',
        },
        resets_on: {
          type: 'string',
          format: 'date',
          description:
            "When the DM count starts again (`YYYY-MM-DD`) — the next 1st, or the billing period's end with billing-period counting — on `message_month_limit_reached`. Absent otherwise.",
        },
        missing_permissions: {
          type: 'array',
          items: { type: 'string' },
          description:
            'The Meta permissions a channel connection login did not grant — on `provider_permissions_missing` (feat-meta-connect-flow CN3). Absent otherwise.',
        },
        expected_client_business_id: {
          type: 'string',
          description:
            'The business portfolio a reconnect expected — on `channel_connection_business_mismatch` (feat-meta-connect-flow CN3). Absent otherwise.',
        },
        plan_room: {
          type: 'object',
          properties: {
            accounts_max: { type: 'integer' },
            accounts_used: { type: 'integer' },
            accounts_free: { type: 'integer' },
          },
          description:
            "The plan's room for channel accounts — beside `limit` / `used` on `plan_account_limit` (feat-meta-connect-flow CN6). Absent otherwise.",
        },
        permission: {
          type: 'string',
          description:
            'The Meta permission a feature needs and the connection lacks — beside `feature` on `permission_not_granted`, so the screen asks for exactly that one (feat-meta-connect-flow AC4). Absent otherwise.',
        },
        window_ends_at: {
          type: 'string',
          format: 'date-time',
          nullable: true,
          description:
            "When the contact's 24-hour messaging window closed (`null` when she never wrote) — on `instagram_conversation_window_closed` (feat-instagram-inbox 2.A.9, 2.B.9). Absent otherwise.",
        },
        stop_reason: {
          type: 'string',
          description:
            "The account's stop that refused a team reply — `login_expired`, `access_off` or `account_not_shared` — on `instagram_account_sending_stopped` (feat-instagram-inbox 2.B.9). Absent otherwise.",
        },
        documentation_url: {
          type: 'string',
          description: 'Link to the documentation page for this error code',
        },
        errors: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              field: {
                type: 'string',
                description:
                  'Offending field, prefixed by its location: `body.<field>`, `params.<param>`, or `query.<field>`',
              },
              message: { type: 'string' },
            },
          },
          description: 'Per-field validation errors (400 validation_error responses only)',
        },
      },
      required: ['type', 'code', 'detail'],
    },
    meta: {
      type: 'object',
      properties: {
        request_id: {
          type: 'string',
          description: 'Server-minted request UUID — quote it in support tickets',
        },
      },
      required: ['request_id'],
    },
  },
};

const EXAMPLE_REQUEST_ID = '018f2c7a-3b4d-4e5f-9a6b-7c8d9e0f1a2b';
const EXAMPLE_DOCUMENTATION_URL = 'https://example.com/resource';

/** Builds a real-envelope error example: `{ error: { type, code, detail, documentation_url, errors? }, meta }`. */
function errorExample(
  type: 'request_error' | 'validation_error',
  code: string,
  detail: string,
  errors?: { field: string; message: string }[],
): Record<string, unknown> {
  return {
    error: {
      type,
      code,
      detail,
      documentation_url: EXAMPLE_DOCUMENTATION_URL,
      ...(errors?.length ? { errors } : {}),
    },
    meta: { request_id: EXAMPLE_REQUEST_ID },
  };
}

/**
 * The 403 example every operation documents: the permission gate's answer, with its `reason`
 * `missing_permission` (launch D83 (6) — the route gate and the service checks carry the same one).
 */
function permissionDeniedExample(): Record<string, unknown> {
  const example = errorExample(
    'request_error',
    'forbidden',
    'Your role lacks the permission this operation requires in the current organization',
  );
  const error = example.error as Record<string, unknown>;
  return { ...example, error: { ...error, reason: 'missing_permission' } };
}

/**
 * The GET routes that answer 409 (response-codes.md: 409 is for mutating routes) — a GET only by
 * the provider's redirect, writing state all the same.
 *
 * @remarks
 * `GET /auth/oauth/{provider}/callback` signs up, links and signs in; in link mode an account
 * already linked to someone else is `409 provider_account_in_use` (feat-instagram-dm-sending
 * § 10.B.9, AT12). `GET /app/social/channel-connections/{channel_connection_id}/shared-assets`
 * re-reads Meta and a refused token moves the connection to error, so a connection that is not
 * connected is `409 channel_connection_not_connected` (feat-meta-connect-flow route 151). Keyed by
 * `"<METHOD> <openapi-path>"`.
 */
const GET_ROUTE_KEYS_ANSWERING_CONFLICT = new Set<string>([
  'GET /api/v1/auth/oauth/{provider}/callback',
  'GET /api/v1/app/social/channel-connections/{channel_connection_id}/shared-assets',
]);

/**
 * Derives this route's own per-field 400 `errors` array — body fields first
 * (from the request schema map), then path params (with their exact id
 * pattern), then query fields — so every fallback 400 example names fields the
 * route actually validates instead of a generic placeholder.
 */
function validationErrorsFor(routeKey: string): { field: string; message: string }[] {
  const bodySchema = routeSchemaMap[routeKey] as { shape?: Record<string, unknown> } | undefined;
  const bodyFields = bodySchema?.shape ? Object.keys(bodySchema.shape) : [];
  if (bodyFields.length > 0) {
    return bodyFields.slice(0, 2).map((field) => ({
      field: `body.${field}`,
      message: 'Required',
    }));
  }
  const paramMatch = /\{([a-z_]+)\}/.exec(routeKey);
  if (paramMatch) {
    const [, param] = paramMatch;
    if (!param) {
      return [];
    }
    const entity = PARAM_NAME_TO_ENTITY[param as keyof typeof PARAM_NAME_TO_ENTITY];
    return [
      {
        field: `params.${param}`,
        message: entity
          ? `Invalid string: must match pattern /^${PUBLIC_ID_PREFIXES[entity]}_[a-z0-9]{21}$/`
          : 'Invalid value',
      },
    ];
  }
  const querySchema = routeQuerySchemaMap[routeKey] as
    | { shape?: Record<string, unknown> }
    | undefined;
  const queryFields = querySchema?.shape ? Object.keys(querySchema.shape) : [];
  if (queryFields.length > 0) {
    return [{ field: `query.${queryFields[0]}`, message: 'Invalid value' }];
  }
  return [{ field: 'body', message: 'Malformed JSON body' }];
}

export function buildResponses(
  method: string,
  routeKey: string,
  responseStrings: Record<string, string>,
): Record<string, object> {
  const responseDefinition = routeResponseMap[routeKey];
  const responses: Record<string, object> = {};
  const translate = (key: string, fallback: string) => responseStrings[key] ?? fallback;

  // The registry is authoritative for the success status; the response map
  // contributes the body schema/example. Routes outside the registry (none
  // today — the catalog sync gate guarantees registry completeness) fall back
  // to the response map's own statusCode, then 200.
  const declaredStatus = successStatusByOpenApiKey[routeKey];

  if (responseDefinition) {
    const statusCode = declaredStatus ?? responseDefinition.statusCode;
    const { schema } = responseDefinition;

    if (statusCode === 303) {
      // The one named method→status exception (P85): Apple's form callback redirects the browser.
      responses['303'] = {
        description: translate('seeOther', 'See Other — the browser is sent on to the app page'),
        headers: {
          Location: {
            description: 'The app page the browser goes to next.',
            schema: { type: 'string', format: 'uri' },
          },
        },
      };
    } else if (schema === null || statusCode === 204) {
      responses[String(statusCode)] = { description: translate('noContent', 'No Content') };
    } else {
      const description =
        statusCode === 201
          ? translate('created', 'Resource created successfully')
          : translate('success', 'Successful operation');
      const isMutatingSuccess = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method);
      responses[String(statusCode)] = {
        description,
        ...(isMutatingSuccess
          ? {
              headers: {
                'X-Idempotency-Replay': {
                  description:
                    'Present and `true` when this response was replayed from the idempotency cache for a reused X-Idempotency-Key.',
                  schema: { type: 'string', enum: ['true'] },
                },
              },
            }
          : {}),
        content: {
          'application/json': withCapturedExample(routeKey, statusCode, {
            schema,
            ...((schema as Record<string, unknown>).example
              ? { example: (schema as Record<string, unknown>).example }
              : {}),
          }),
        },
      };
    }
  } else {
    const statusCode = declaredStatus ?? 200;
    const description =
      statusCode === 204
        ? translate('noContent', 'No Content')
        : statusCode === 201
          ? translate('created', 'Resource created successfully')
          : translate('success', 'Successful operation');
    responses[String(statusCode)] = { description };
  }

  // Any body-carrying method can 400 (malformed JSON hits the parser even when the
  // route maps no JSON body; Stripe webhooks 400 on signature failure) — only
  // param-less, query-less GET/DELETE have truly nothing to validate.
  const acceptsBody = ['POST', 'PATCH', 'PUT'].includes(method);
  const hasPathParams = routeKey.includes('{');
  const hasQueryParams = routeKey in routeQuerySchemaMap;
  if (acceptsBody || hasPathParams || hasQueryParams) {
    responses['400'] = {
      description: translate('validationError', 'Validation error'),
      content: {
        'application/json': withCapturedExample(routeKey, 400, {
          schema: errorResponseSchema,
          example: errorExample(
            'validation_error',
            'invalid_field',
            'Invalid values for fields in request',
            validationErrorsFor(routeKey),
          ),
        }),
      },
    };
  }
  responses['401'] = {
    description: translate(
      'unauthorized',
      'Unauthorized — the Authorization header is missing, malformed, or carries an expired/revoked access token. Obtain a token via POST /api/v1/auth/email/login (or /auth/refresh) and send it as `Authorization: Bearer <ACCESS_TOKEN>`.',
    ),
    content: {
      'application/json': withCapturedExample(routeKey, 401, {
        schema: errorResponseSchema,
        example: errorExample(
          'request_error',
          'unauthorized',
          'Access token missing, expired, or revoked — authenticate via POST /api/v1/auth/email/login and retry with Authorization: Bearer <ACCESS_TOKEN>',
        ),
      }),
    },
  };
  responses['403'] = {
    description: translate('forbidden', 'Forbidden'),
    content: {
      'application/json': withCapturedExample(routeKey, 403, {
        schema: errorResponseSchema,
        example: permissionDeniedExample(),
      }),
    },
  };
  responses['404'] = {
    description: translate('notFound', 'Not Found'),
    content: {
      'application/json': withCapturedExample(routeKey, 404, {
        schema: errorResponseSchema,
        example: errorExample('request_error', 'not_found', 'Resource not found'),
      }),
    },
  };
  if (routeKey.includes('/api/v1/mcp')) {
    // MCP streamable HTTP requires an Accept header naming a supported type.
    responses['406'] = {
      description: translate('notAcceptable', 'Not Acceptable'),
      content: {
        'application/json': withCapturedExample(routeKey, 406, {
          schema: errorResponseSchema,
          example: errorExample(
            'request_error',
            'not_acceptable',
            'Accept header missing or names an unsupported media type',
          ),
        }),
      },
    };
  }
  const isMutating = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(method);
  if (isMutating || GET_ROUTE_KEYS_ANSWERING_CONFLICT.has(routeKey)) {
    // 409 covers resource/state conflicts AND the idempotency middleware's
    // in-flight duplicate (same X-Idempotency-Key while the first request runs).
    responses['409'] = {
      description: translate('conflict', 'Conflict'),
      content: {
        'application/json': withCapturedExample(routeKey, 409, {
          schema: errorResponseSchema,
          example: errorExample(
            'request_error',
            'conflict',
            'Resource already exists or the current state does not allow this transition',
          ),
        }),
      },
    };
  }
  if (isMutating) {
    // 422 covers business-rule rejections (UnprocessableEntityError) and the
    // idempotency middleware's key-reuse-with-different-payload fingerprint check,
    // which guards every mutating route accepting X-Idempotency-Key.
    responses['422'] = {
      description: translate('unprocessableEntity', 'Unprocessable Entity'),
      content: {
        'application/json': withCapturedExample(routeKey, 422, {
          schema: errorResponseSchema,
          example: errorExample(
            'request_error',
            'unprocessable_entity',
            'Business rule violation or X-Idempotency-Key reused with a different payload',
          ),
        }),
      },
    };
  }
  if (['POST', 'PATCH', 'PUT'].includes(method)) {
    // Fastify-level body rejections on JSON-carrying methods.
    responses['413'] = {
      description: translate('payloadTooLarge', 'Payload Too Large'),
      content: {
        'application/json': withCapturedExample(routeKey, 413, {
          schema: errorResponseSchema,
          example: errorExample(
            'request_error',
            'payload_too_large',
            'Request body exceeds the size limit',
          ),
        }),
      },
    };
    responses['415'] = {
      description: translate('unsupportedMediaType', 'Unsupported Media Type'),
      content: {
        'application/json': withCapturedExample(routeKey, 415, {
          schema: errorResponseSchema,
          example: errorExample(
            'request_error',
            'unsupported_media_type',
            'Content-Type must be application/json',
          ),
        }),
      },
    };
  }
  // Every route sits behind the global + per-route rate limits.
  responses['429'] = {
    description: translate('tooManyRequests', 'Too Many Requests'),
    headers: {
      'Retry-After': {
        description: 'Seconds to wait before retrying.',
        schema: { type: 'integer' },
      },
      'X-RateLimit-Limit': {
        description: 'Request budget for the current window.',
        schema: { type: 'integer' },
      },
      'X-RateLimit-Remaining': {
        description: 'Requests left in the current window.',
        schema: { type: 'integer' },
      },
      'X-RateLimit-Reset': {
        description: 'Seconds until the window resets.',
        schema: { type: 'integer' },
      },
    },
    content: {
      'application/json': withCapturedExample(routeKey, 429, {
        schema: errorResponseSchema,
        example: errorExample(
          'request_error',
          'rate_limited',
          'Too many requests — wait Retry-After seconds before retrying',
        ),
      }),
    },
  };
  responses['500'] = {
    description: translate('internalError', 'Internal Server Error'),
    content: {
      'application/json': withCapturedExample(routeKey, 500, {
        schema: errorResponseSchema,
        example: errorExample('request_error', 'internal_error', EXTERNAL_ERROR_MESSAGE),
      }),
    },
  };

  return responses;
}
