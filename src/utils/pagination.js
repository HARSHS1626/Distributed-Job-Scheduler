// Shared pagination helper: clamps page/limit and produces the envelope.
export function parsePage(query) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
  return { page, limit, offset: (page - 1) * limit };
}
export const envelope = (data, page, limit, total) =>
  ({ data, page, limit, total: Number(total) });
