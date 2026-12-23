/** Foods in the order they were logged. Without it Postgres may return an edited meal's foods in any order. */
export const loggedOrder = { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] };
