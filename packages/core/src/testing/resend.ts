/// <reference types="vite/client" />
import type { TestConvex } from "convex-test";
import type { GenericMutationCtx, AnyDataModel } from "convex/server";
import {
  componentsGeneric,
  createFunctionHandle,
  type FunctionReference,
  type GenericSchema,
  type SchemaDefinition,
} from "convex/server";
import type { EmailSenderConfig } from "../components/email/validation.ts";
import schema from "./resendStub/schema.ts";
const modules = import.meta.glob("./resendStub/**/*.ts");

type T = TestConvex<SchemaDefinition<GenericSchema, boolean>>;

/**
 * Register a stub of the `@convex-dev/resend` component with a
 * `convex-test` instance.
 *
 * The stub records each email in its `emails` table instead of sending
 * it. Tests read the table with {@link sentEmails} to make assertions
 * about the sent emails.
 *
 * @param t - The test convex instance, e.g. from calling `convexTest`.
 * @param name - The name of the component, as registered in convex.config.ts.
 */
export function registerResendStub(t: T, name: string = "resend") {
  t.registerComponent(name, schema, modules);
}

/**
 * A sender config that points at the stub, for the `start` mutations of
 * the email component. Register the stub first.
 *
 * @param t - The test convex instance.
 * @param name - The name the stub was registered with.
 */
export async function stubEmailSender(
  t: T,
  name: string = "resend",
): Promise<EmailSenderConfig> {
  type StubApi = {
    lib: { sendEmail: FunctionReference<"mutation", "internal"> };
  };
  const stub = componentsGeneric()[name] as unknown as StubApi;
  const sendEmailHandle = await t.run(
    async () => await createFunctionHandle(stub.lib.sendEmail),
  );
  return {
    kind: "resend",
    sendEmailHandle,
    from: "Test App <auth@example.com>",
    apiKey: "re_test_key",
    initialBackoffMs: 0,
    retryAttempts: 0,
  };
}

/** One email that the stub recorded. */
export type SentEmail = {
  from: string;
  to: string[];
  subject?: string;
  html?: string;
  text?: string;
};

/**
 * The emails that the stub recorded, oldest first.
 *
 * `convex-test` exposes `runInComponent` at runtime but does not declare
 * it, hence the cast.
 */
export function sentEmails(
  t: T,
  name: string = "resend",
): Promise<SentEmail[]> {
  const testApi = t as unknown as {
    runInComponent<Output>(
      componentPath: string,
      handler: (ctx: GenericMutationCtx<AnyDataModel>) => Promise<Output>,
    ): Promise<Output>;
  };
  return testApi.runInComponent(name, async (ctx) => {
    const rows = await ctx.db.query("emails").collect();
    return rows.map((row) => {
      const email: SentEmail = {
        from: row.from as string,
        to: row.to as string[],
      };
      if (row.subject !== undefined) email.subject = row.subject as string;
      if (row.html !== undefined) email.html = row.html as string;
      if (row.text !== undefined) email.text = row.text as string;
      return email;
    });
  });
}
export default {
  registerResendStub,
  stubEmailSender,
  sentEmails,
  schema,
  modules,
};
