export class HttpError extends Error {
  constructor(public status: number, public detail: unknown) { super(typeof detail === "string" ? detail : JSON.stringify(detail)); }
}
export const generic401 = (): HttpError => new HttpError(401, "invalid_credentials");
