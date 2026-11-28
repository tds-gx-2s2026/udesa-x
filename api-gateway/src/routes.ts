export type ServiceName = 'identity' | 'post' | 'social' | 'notification' | 'messaging' | 'ai';

export type Role = 'USER' | 'MODERATOR' | 'SUPERADMIN';
export interface PublicRoute {
  roles?: readonly Role[];
  methods: readonly string[];
  publicPattern: RegExp;
  telemetryPath: string;
  service: ServiceName;
  rewrite: (path: string) => string;
  description: string;
  // Only answers WebSocket handshakes; every other route rejects them.
  websocket?: boolean;
}

const keep = (path: string): string => path;
const stripIdentity = (path: string): string => path.replace(/^\/identity/, '');
const stripSocial = (path: string): string => path.replace(/^\/social/, '');
const postMedia = (path: string): string => path.replace(/^\/posts\/media/, '/media');
// Canonical UUID: Social rejects anything else with 422, so fail earlier with 404.
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

export const NOTES_DRAFT_PATH = '/ai/notes/draft';
const NOTE_DRAFT_PATTERN = /^\/ai\/notes\/draft\/?$/;
// Ids are 24 hex (post-service); nothing else is assumed about them.
const NOTE_PUBLISH_PATTERN = /^\/posts\/[0-9a-fA-F]{24}\/context-notes\/[0-9a-fA-F]{24}\/publish\/?$/;
export const isNoteDraft = (path: string): boolean => NOTE_DRAFT_PATTERN.test(path);
export const isNotePublish = (path: string): boolean => NOTE_PUBLISH_PATTERN.test(path);

export const PUBLIC_ROUTES: readonly PublicRoute[] = [
  { methods: ['GET'], telemetryPath: '/api/posts/semantic-search',
    publicPattern: /^\/posts\/semantic-search\/?$/, service: 'post', rewrite: keep,
    description: 'Semantic post search for the assistant (#281)',
  },
  { methods: ['POST'], telemetryPath: '/api/ai/assistant',
    publicPattern: /^\/ai\/assistant\/?$/, service: 'ai', rewrite: keep,
    description: 'Read-only Explore assistant (#284)',
  },
  { methods: ['POST'], telemetryPath: '/api/ai/assistant/feedback',
    publicPattern: /^\/ai\/assistant\/feedback\/?$/, service: 'ai', rewrite: keep,
    description: 'Assistant response feedback (#323)',
  },
  { methods: ['POST'], telemetryPath: '/api/ai/notes/draft',
    publicPattern: NOTE_DRAFT_PATTERN, service: 'ai', rewrite: keep,
    description: 'Draft an AI context note from a verification (#285)',
  },
  { methods: ['POST'], telemetryPath: '/api/posts/:id/context-notes/:draftId/publish',
    publicPattern: NOTE_PUBLISH_PATTERN, service: 'post', rewrite: keep,
    description: 'Publish a reviewed context note as a reply (#285)',
  },
  {
    methods: ['POST'], telemetryPath: '/api/identity/users/me/feedback',
    publicPattern: /^\/identity\/users\/me\/feedback\/?$/,
    service: 'identity', rewrite: stripIdentity, description: 'Submit feedback (#16)',
  },
  {
    methods: ['GET'], telemetryPath: '/api/social/mutes',
    publicPattern: /^\/social\/mutes\/?$/,
    service: 'social', rewrite: stripSocial, description: 'Private mute list (#44)',
  },
  {
    methods: ['POST', 'DELETE'], telemetryPath: '/api/social/mutes/:id',
    publicPattern: new RegExp(`^/social/mutes/${UUID}/?$`, 'i'),
    service: 'social', rewrite: stripSocial, description: 'Mute and unmute (#44)',
  },
  {
    methods: ['GET', 'POST'], telemetryPath: '/api/social/lists',
    publicPattern: /^\/social\/lists\/?$/,
    service: 'social', rewrite: stripSocial, description: 'List and create custom lists (#42)',
  },
  {
    methods: ['PATCH', 'DELETE'], telemetryPath: '/api/social/lists/:id',
    publicPattern: new RegExp(`^/social/lists/${UUID}/?$`, 'i'),
    service: 'social', rewrite: stripSocial, description: 'Rename and delete a custom list (#42)',
  },
  {
    methods: ['GET'], telemetryPath: '/api/social/lists/:id/members',
    publicPattern: new RegExp(`^/social/lists/${UUID}/members/?$`, 'i'),
    service: 'social', rewrite: stripSocial, description: 'List members of a custom list (#42)',
  },
  {
    methods: ['PUT', 'DELETE'], telemetryPath: '/api/social/lists/:id/members/:userId',
    publicPattern: new RegExp(`^/social/lists/${UUID}/members/${UUID}/?$`, 'i'),
    service: 'social', rewrite: stripSocial, description: 'Add and remove a list member (#42)',
  },
  {
    methods: ['GET'], telemetryPath: '/api/posts/feed/lists/:id',
    publicPattern: new RegExp(`^/posts/feed/lists/${UUID}/?$`, 'i'),
    service: 'post', rewrite: keep, description: 'Feed of a custom list (#42)',
  },
  {
    methods: ['POST'],
    telemetryPath: '/api/identity/auth/admin/login',
    publicPattern: /^\/identity\/auth\/admin\/login\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Administrative login',
  },
  {
    methods: ['POST'],
    telemetryPath: '/api/identity/auth/admin/first-password',
    publicPattern: /^\/identity\/auth\/admin\/first-password\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Mandatory change of an administrator temporary password (#50)',
  },
  {
    // Identity re-checks the actor against its database; this is the first barrier.
    roles: ['SUPERADMIN'],
    methods: ['GET', 'POST'],
    telemetryPath: '/api/identity/admin/admins',
    publicPattern: /^\/identity\/admin\/admins\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'List and create administrators (#50)',
  },
  {
    roles: ['SUPERADMIN'],
    methods: ['POST'],
    telemetryPath: '/api/identity/admin/admins/:id/temporary-password',
    publicPattern: new RegExp(`^/identity/admin/admins/${UUID}/temporary-password/?$`, 'i'),
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Regenerate an administrator temporary password (#50)',
  },
  {
    methods: ['POST'],
    telemetryPath: '/api/identity/auth/:command',
    publicPattern: /^\/identity\/auth\/(register|verify-email|resend-verification|login|refresh|validate|logout|forgot-password|reset-password)\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Identity authentication commands',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/identity/auth/:email-link',
    publicPattern: /^\/identity\/auth\/(verify-email|reset-password)\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Identity email links: verification and password reset form',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/identity/users/search',
    publicPattern: /^\/identity\/users\/search\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Search users',
  },
  {
    // #162: bloqueo administrativo. Roles explicitos, como exige el contrato de estado.
    roles: ['MODERATOR', 'SUPERADMIN'],
    methods: ['GET'],
    telemetryPath: '/api/identity/admin/users/lookup',
    publicPattern: /^\/identity\/admin\/users\/lookup\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Admin exact user lookup',
  },
  {
    roles: ['MODERATOR', 'SUPERADMIN'],
    methods: ['POST'],
    telemetryPath: '/api/identity/admin/users/:id/:action',
    publicPattern: /^\/identity\/admin\/users\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(suspend|reactivate)\/?$/i,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Admin suspend and reactivate account',
  },
  {
    // #160: buscador del Backoffice (parcial por email o handle, paginado).
    roles: ['MODERATOR', 'SUPERADMIN'],
    methods: ['GET'],
    telemetryPath: '/api/identity/admin/users',
    publicPattern: /^\/identity\/admin\/users\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Admin user search',
  },
  {
    // #160: detalle con seguidores y posts. Solo UUID: lookup y export tienen su propia regla.
    roles: ['MODERATOR', 'SUPERADMIN'],
    methods: ['GET'],
    telemetryPath: '/api/identity/admin/users/:id',
    publicPattern: new RegExp(`^/identity/admin/users/${UUID}/?$`, 'i'),
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Admin user detail with counters',
  },
  {
    // #169: exportacion CSV de usuarios, exclusiva de SUPERADMIN (CA.2 de #57).
    roles: ['SUPERADMIN'],
    methods: ['GET'],
    telemetryPath: '/api/identity/admin/users/export',
    publicPattern: /^\/identity\/admin\/users\/export\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Admin users CSV export',
  },
  {
    // #55: logs de auditoría, solo lectura para SUPERADMIN.
    roles: ['SUPERADMIN'],
    methods: ['GET'],
    telemetryPath: '/api/identity/admin/audit-logs',
    publicPattern: /^\/identity\/admin\/audit-logs\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Admin audit logs',
  },
  {
    // #61: bandeja de feedback del backoffice. Identity vuelve a chequear el rol y que el admin este activo.
    roles: ['MODERATOR', 'SUPERADMIN'],
    methods: ['GET'],
    telemetryPath: '/api/identity/admin/feedback',
    publicPattern: /^\/identity\/admin\/feedback\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Admin feedback inbox (#61)',
  },
  {
    // #61: marcar un reporte como leido o resuelto.
    roles: ['MODERATOR', 'SUPERADMIN'],
    methods: ['POST'],
    telemetryPath: '/api/identity/admin/feedback/:id/:action',
    publicPattern: new RegExp(`^/identity/admin/feedback/${UUID}/(read|resolve)/?$`, 'i'),
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Admin mark feedback as read or resolved (#61)',
  },
  {
    methods: ['GET', 'PATCH', 'DELETE'],
    telemetryPath: '/api/identity/users/me',
    publicPattern: /^\/identity\/users\/me\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Current identity profile',
  },
  {
    methods: ['PATCH'],
    telemetryPath: '/api/identity/users/me/privacy',
    publicPattern: /^\/identity\/users\/me\/privacy\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Current identity privacy',
  },
  {
    methods: ['PUT'],
    telemetryPath: '/api/identity/users/me/password',
    publicPattern: /^\/identity\/users\/me\/password\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Current identity password',
  },
  {
    methods: ['PUT', 'DELETE'],
    telemetryPath: '/api/identity/users/me/:media',
    publicPattern: /^\/identity\/users\/me\/(avatar|header)\/?$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Current identity media',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/identity/media/:file',
    publicPattern: /^\/identity\/media\/.+$/,
    service: 'identity',
    rewrite: stripIdentity,
    description: 'Identity-owned media',
  },
  {
    methods: ['POST'],
    telemetryPath: '/api/posts',
    publicPattern: /^\/posts\/?$/,
    service: 'post',
    rewrite: keep,
    description: 'Create post',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/posts/feed',
    publicPattern: /^\/posts\/feed\/?$/,
    service: 'post',
    rewrite: keep,
    description: 'Feed',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/posts/for-you',
    publicPattern: /^\/posts\/for-you\/?$/,
    service: 'post',
    rewrite: keep,
    description: 'For You feed',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/posts/search',
    publicPattern: /^\/posts\/search\/?$/,
    service: 'post',
    rewrite: keep,
    description: 'Search posts',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/posts/trending',
    publicPattern: /^\/posts\/trending\/?$/,
    service: 'post',
    rewrite: keep,
    description: 'Trending hashtags',
  },
  {
    methods: ['GET', 'DELETE'],
    telemetryPath: '/api/posts/:id',
    publicPattern: /^\/posts\/(?![sS][eE][mM][aA][nN][tT][iI][cC]-[sS][eE][aA][rR][cC][hH](?:\/|$)|trending(?:\/|$)|feed(?:\/|$)|for-you(?:\/|$)|search(?:\/|$)|media(?:\/|$)|bookmarks(?:\/|$))[^/]+\/?$/,
    service: 'post',
    rewrite: keep,
    description: 'Read or delete post',
  },
  {
    methods: ['POST', 'DELETE', 'GET'],
    telemetryPath: '/api/posts/:id/retweet',
    publicPattern: /^\/posts\/[^/]+\/retweet\/?$/,
    service: 'post',
    rewrite: keep,
    description: 'Repost state and commands',
  },
  {
    methods: ['GET', 'POST'],
    telemetryPath: '/api/posts/:id/replies',
    publicPattern: /^\/posts\/[^/]+\/replies\/?$/,
    service: 'post',
    rewrite: keep,
    description: 'Reply timeline and creation',
  },
  {
    methods: ['PUT', 'DELETE'],
    telemetryPath: '/api/posts/:id/like',
    publicPattern: /^\/posts\/[^/]+\/like\/?$/,
    service: 'post',
    rewrite: keep,
    description: 'Like commands',
  },
  {
    methods: ['PUT', 'DELETE'],
    telemetryPath: '/api/posts/:id/bookmark',
    publicPattern: /^\/posts\/[^/]+\/bookmark\/?$/,
    service: 'post',
    rewrite: keep,
    description: 'Bookmark commands',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/posts/bookmarks',
    publicPattern: /^\/posts\/bookmarks\/?$/,
    service: 'post',
    rewrite: keep,
    description: 'Bookmarks list',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/posts/media/:file',
    publicPattern: /^\/posts\/media\/[^/]+\/?$/,
    service: 'post',
    rewrite: postMedia,
    description: 'Post-owned media',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/profiles/:id',
    publicPattern: /^\/profiles\/[0-9a-f-]+\/?$/i,
    service: 'post',
    rewrite: keep,
    description: 'Composed public profile',
  },
  {
    methods: ['PUT', 'DELETE'],
    telemetryPath: '/api/devices/:id',
    publicPattern: /^\/devices\/[A-Za-z0-9._-]{1,128}\/?$/,
    service: 'notification',
    rewrite: keep,
    description: 'Register or deactivate a push device (#148)',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/notifications',
    publicPattern: /^\/notifications\/?$/,
    service: 'notification',
    rewrite: keep,
    description: 'Notification center list (#47)',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/notifications/unread-count',
    publicPattern: /^\/notifications\/unread-count\/?$/,
    service: 'notification',
    rewrite: keep,
    description: 'Unread notification count (#47)',
  },
  {
    methods: ['PATCH'],
    telemetryPath: '/api/notifications/:id/read',
    publicPattern: /^\/notifications\/[0-9a-fA-F]{24}\/read\/?$/,
    service: 'notification',
    rewrite: keep,
    description: 'Mark notification as read (#47)',
  },
  {
    methods: ['POST'],
    telemetryPath: '/api/notifications/read-all',
    publicPattern: /^\/notifications\/read-all\/?$/,
    service: 'notification',
    rewrite: keep,
    description: 'Mark all notifications as read (#47)',
  },
  {
    methods: ['DELETE'],
    telemetryPath: '/api/notifications/:id',
    publicPattern: /^\/notifications\/[0-9a-fA-F]{24}\/?$/,
    service: 'notification',
    rewrite: keep,
    description: 'Delete notification (#47)',
  },
  {
    methods: ['GET', 'PATCH'],
    telemetryPath: '/api/notifications/preferences',
    publicPattern: /^\/notifications\/preferences\/?$/,
    service: 'notification',
    rewrite: keep,
    description: 'Notification push preferences (#49)',
  },
  {
    methods: ['POST', 'DELETE'],
    telemetryPath: '/api/social/follows/:id',
    publicPattern: /^\/social\/follows\/[0-9a-f-]+\/?$/i,
    service: 'social',
    rewrite: stripSocial,
    description: 'Follow commands',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/social/blocks',
    publicPattern: /^\/social\/blocks\/?$/,
    service: 'social',
    rewrite: stripSocial,
    description: 'Blocked users of the current user',
  },
  {
    methods: ['POST', 'DELETE'],
    telemetryPath: '/api/social/blocks/:id',
    publicPattern: new RegExp(`^/social/blocks/${UUID}/?$`, 'i'),
    service: 'social',
    rewrite: stripSocial,
    description: 'Block commands',
  },
  {
    // #133: denunciar a un usuario.
    methods: ['POST'],
    telemetryPath: '/api/social/reports/:id',
    publicPattern: new RegExp(`^/social/reports/${UUID}/?$`, 'i'),
    service: 'social',
    rewrite: stripSocial,
    description: 'Report a user',
  },
  {
    // #133: denuncias pendientes para el backoffice. Social vuelve a chequear el rol.
    roles: ['MODERATOR', 'SUPERADMIN'],
    methods: ['GET'],
    telemetryPath: '/api/social/admin/reports',
    publicPattern: /^\/social\/admin\/reports\/?$/,
    service: 'social',
    rewrite: stripSocial,
    description: 'Admin pending user reports',
  },
  {
    // #56: casos de denuncias agrupados por usuario reportado para el backoffice. Social vuelve a chequear el rol.
    roles: ['MODERATOR', 'SUPERADMIN'],
    methods: ['GET'],
    telemetryPath: '/api/social/admin/reports/cases',
    publicPattern: /^\/social\/admin\/reports\/cases\/?$/,
    service: 'social',
    rewrite: stripSocial,
    description: 'Admin report cases',
  },
  {
    // #56: descartar una denuncia individual. Social vuelve a chequear el rol.
    roles: ['MODERATOR', 'SUPERADMIN'],
    methods: ['POST'],
    telemetryPath: '/api/social/admin/reports/:id/dismiss',
    publicPattern: new RegExp(`^/social/admin/reports/${UUID}/dismiss/?$`, 'i'),
    service: 'social',
    rewrite: stripSocial,
    description: 'Admin dismiss report',
  },
  {
    // #56: resolver el caso de un usuario reportado. Social vuelve a chequear el rol.
    roles: ['MODERATOR', 'SUPERADMIN'],
    methods: ['POST'],
    telemetryPath: '/api/social/admin/reports/cases/:id/resolve',
    publicPattern: new RegExp(`^/social/admin/reports/cases/${UUID}/resolve/?$`, 'i'),
    service: 'social',
    rewrite: stripSocial,
    description: 'Admin resolve report case',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/social/follow-requests',
    publicPattern: /^\/social\/follow-requests\/?$/,
    service: 'social',
    rewrite: stripSocial,
    description: 'Pending follow requests received by the current user (#242)',
  },
  {
    methods: ['POST'],
    telemetryPath: '/api/social/follow-requests/:id/approve',
    publicPattern: new RegExp(`^/social/follow-requests/${UUID}/approve/?$`, 'i'),
    service: 'social',
    rewrite: stripSocial,
    description: 'Approve a received follow request (#242)',
  },
  {
    methods: ['DELETE'],
    telemetryPath: '/api/social/follow-requests/:id',
    publicPattern: new RegExp(`^/social/follow-requests/${UUID}/?$`, 'i'),
    service: 'social',
    rewrite: stripSocial,
    description: 'Reject a received follow request (#242)',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/social/profiles/:id/:connections',
    publicPattern: new RegExp(`^/social/profiles/${UUID}/(followers|following)/?$`, 'i'),
    service: 'social',
    rewrite: stripSocial,
    description: 'Followers and following lists',
  },
  {
    methods: ['GET', 'POST'],
    telemetryPath: '/api/conversations',
    publicPattern: /^\/conversations\/?$/,
    service: 'messaging',
    rewrite: keep,
    description: 'List or open direct message conversations (#135)',
  },
  {
    methods: ['GET', 'POST'],
    telemetryPath: '/api/conversations/:id/messages',
    publicPattern: new RegExp(`^/conversations/${UUID}/messages/?$`, 'i'),
    service: 'messaging',
    rewrite: keep,
    description: 'Read history or send a direct message (#135)',
  },
  {
    methods: ['POST'],
    telemetryPath: '/api/conversations/:id/read',
    publicPattern: new RegExp(`^/conversations/${UUID}/read/?$`, 'i'),
    service: 'messaging',
    rewrite: keep,
    description: 'Mark a conversation as read (#135)',
  },
  {
    methods: ['GET'],
    telemetryPath: '/api/ws/messages',
    publicPattern: /^\/ws\/messages\/?$/,
    service: 'messaging',
    rewrite: keep,
    description: 'Receive direct messages over WebSocket (#135)',
    websocket: true,
  },
];

export interface RouteMatch {
  anonymous: boolean;
  roles: readonly Role[];
  service: ServiceName;
  upstreamPath: string;
  description: string;
  websocket: boolean;
}

export function matchPublicRoute(method: string, path: string): RouteMatch | null {
  // Reject ambiguous encodings before any upstream can normalize the path.
  if (!path.startsWith('/') || /[%\\;]/.test(path) || [...path].some((character) => character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127) ||
      path.split('/').some((segment) => segment === '.' || segment === '..')) return null;
  const normalizedMethod = method.toUpperCase();
  const route = PUBLIC_ROUTES.find(
    (candidate) =>
      candidate.methods.includes(normalizedMethod) &&
      candidate.publicPattern.test(path),
  );
  return route
    ? {
        anonymous: isAnonymous(normalizedMethod, path),
        roles: route.roles ?? ['USER', 'MODERATOR', 'SUPERADMIN'],
        service: route.service,
        upstreamPath: withoutTrailingSlash(route.rewrite(path)),
        description: route.description,
        websocket: route.websocket ?? false,
      }
    : null;
}

// The allowlist accepts an optional trailing slash, but Identity runs Spring Boot 4,
// which does not match `/admin/users/` to `/admin/users` and answers 404. The
// upstream always gets the path without it; the root stays `/`.
function withoutTrailingSlash(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

// Anonymous media reads; the gateway gives them their own rate-limit quota.
export function isMediaRead(method: string, path: string): boolean {
  return method.toUpperCase() === 'GET' && /^\/(identity\/media\/.+|posts\/media\/[^/]+\/?)$/.test(path);
}

function isAnonymous(method: string, path: string): boolean {
  if (isMediaRead(method, path)) return true;
  if (method === 'GET' && /^\/identity\/auth\/(verify-email|reset-password)\/?$/.test(path)) return true;
  return method === 'POST' && /^\/identity\/auth\/(register|verify-email|resend-verification|login|admin\/login|admin\/first-password|refresh|forgot-password|reset-password)\/?$/.test(path);
}
