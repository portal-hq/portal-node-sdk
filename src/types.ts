// Hand-written helpers that turn openapi-typescript's `operations` map into request/response types.
type Simplify<T> = { [K in keyof T]: T[K] } & {};
type Get<T, K extends PropertyKey> = T extends unknown ? (K extends keyof T ? Exclude<T[K], undefined> : never) : never;
type OrEmpty<T> = [T] extends [never] ? {} : T;

type JsonOf<C> = C extends { 'application/json': infer J } ? J : C extends { 'text/plain': infer P } ? P : never;
type BodyOf<Op> = JsonOf<Get<Get<Op, 'requestBody'>, 'content'>>;

export type PathParams<Op> = OrEmpty<Get<Get<Op, 'parameters'>, 'path'>>;
export type QueryParams<Op> = OrEmpty<Get<Get<Op, 'parameters'>, 'query'>>;
export type FlatBody<Op> = BodyOf<Op> extends object ? BodyOf<Op> : {};
export type KeyBody<Op> = [BodyOf<Op>] extends [never] ? {} : undefined extends Op[keyof Op & 'requestBody'] ? { body?: BodyOf<Op> } : { body: BodyOf<Op> };
export type Req<T> = Simplify<T>;

export type Res<Op> = JsonOf<Get<Get<Get<Op, 'responses'>, 200 | 201>, 'content'>> extends infer R ? ([R] extends [never] ? void : R) : never;
