import type { NextFunction, Request, RequestHandler, Response, Router } from "express";
import multer from "multer";
import { z } from "zod";
import { MAX_PHOTO_BYTES, type Role, type SessionUser } from "@fixmyjilla/shared";
import { authenticate } from "./auth.ts";
import { badRequest, forbidden, unauthorized } from "./errors.ts";

type Access = "public" | "user" | "admin" | "superadmin";
type Out<S> = S extends z.ZodType ? z.output<S> : undefined;

interface RouteDef<P, Q, B> {
  method: "get" | "post" | "patch" | "delete";
  path: string;
  tag: string;
  summary: string;
  access: Access;
  params?: P;
  query?: Q;
  body?: B;
  photo?: boolean;
  status?: number;
  use?: RequestHandler[];
}

interface Context<P, Q, B, A extends Access> {
  params: Out<P>;
  query: Out<Q>;
  body: Out<B>;
  user: A extends "public" ? SessionUser | undefined : SessionUser;
  photo: Buffer;
  req: Request;
  res: Response;
}

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_BYTES, files: 1 } });
const ALLOWED: Record<Exclude<Access, "public">, Role[]> = {
  user: ["citizen", "admin", "superadmin"],
  admin: ["admin", "superadmin"],
  superadmin: ["superadmin"],
};

function parse(schema: z.ZodType | undefined, value: unknown) {
  if (!schema) return undefined;
  const result = schema.safeParse(value ?? {});
  if (!result.success) {
    throw badRequest(
      "Check the highlighted fields",
      result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    );
  }
  return result.data;
}

const paths: Record<string, Record<string, unknown>> = {};

/**
 * One declaration drives access control, validation, the handler's types and the
 * OpenAPI document, so a route cannot ship with the docs or the guard missing.
 */
export function route<
  A extends Access,
  P extends z.ZodType | undefined = undefined,
  Q extends z.ZodType | undefined = undefined,
  B extends z.ZodType | undefined = undefined,
>(router: Router, def: RouteDef<P, Q, B> & { access: A }, handler: (ctx: Context<P, Q, B, A>) => Promise<unknown>) {
  document(def);
  const guard = async (req: Request, _res: Response, next: NextFunction) => {
    const user = await authenticate(req);
    if (def.access !== "public") {
      if (!user) throw unauthorized();
      if (!ALLOWED[def.access as Exclude<Access, "public">].includes(user.role)) throw forbidden();
    }
    req.user = user;
    next();
  };
  // The guard runs before the upload is buffered, so anonymous clients cannot make us hold files.
  const chain: RequestHandler[] = [...(def.use ?? []), guard];
  if (def.photo) chain.push(upload.single("photo"));
  router[def.method](def.path, ...chain, async (req: Request, res: Response) => {
    if (def.photo && !req.file) throw badRequest("Add a photo");
    const result = await handler({
      params: parse(def.params, req.params),
      query: parse(def.query, req.query),
      body: parse(def.body, req.body),
      user: req.user,
      photo: req.file?.buffer,
      req,
      res,
    } as Context<P, Q, B, A>);
    if (res.headersSent) return;
    if (result === undefined) res.status(204).end();
    else res.status(def.status ?? 200).json(result);
  });
}

function document(def: RouteDef<z.ZodType | undefined, z.ZodType | undefined, z.ZodType | undefined>) {
  const schemaOf = (s: z.ZodType) =>
    z.toJSONSchema(s, { io: "input", unrepresentable: "any", target: "openapi-3.0" }) as {
      properties?: Record<string, unknown>;
      required?: string[];
    };
  const parameters = (["params", "query"] as const).flatMap((where) => {
    const s = def[where];
    if (!s) return [];
    const { properties = {}, required = [] } = schemaOf(s);
    return Object.entries(properties).map(([name, schema]) => ({
      name,
      in: where === "params" ? "path" : "query",
      required: where === "params" || required.includes(name),
      schema,
    }));
  });
  const body = def.body ? schemaOf(def.body) : { type: "object", properties: {} };
  const requestBody = def.photo
    ? {
        content: {
          "multipart/form-data": {
            schema: { ...body, properties: { ...body.properties, photo: { type: "string", format: "binary" } } },
          },
        },
      }
    : def.body && { content: { "application/json": { schema: body } } };
  const path = def.path.replace(/:(\w+)/g, "{$1}");
  (paths[path] ??= {})[def.method] = {
    tags: [def.tag],
    summary: def.summary,
    description: `Access: ${def.access}`,
    parameters,
    ...(requestBody && { requestBody }),
    ...(def.access !== "public" && { security: [{ bearer: [] }] }),
    responses: { [def.status ?? 200]: { description: "Success" }, default: { description: "Error: { error: { code, message, details? } }" } },
  };
}

export const openapi = () => ({
  openapi: "3.0.3",
  info: { title: "FixMyJilla API", version: "2.0.0" },
  servers: [{ url: "/api/v1" }],
  components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } } },
  paths,
});

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: SessionUser;
    }
  }
}
