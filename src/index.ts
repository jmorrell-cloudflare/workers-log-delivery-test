/**
 *
 * This Worker emits uniquely-identifiable console.log lines from several handler
 * shapes so we can count, downstream in the otlp-payload-logger, how many of
 * each shape's logs actually arrive over the OTLP destination path
 * (stream=opentelemetry_logs, the Streaming Tail Worker path).
 *
 * Each log line is structured so it can be grepped/counted from the received
 * OTLP payloads:
 *   REPRO run=<RUN> mode=<MODE> req=<N> seq=<S>
 *
 * Drive it with:  GET /<mode>?run=<RUN>&req=<N>
 *   modes: sync | async-timer | async-fetch | async-microtask | sync-waituntil
 */

function log(run: string, mode: string, req: string, seq: number, extra = "") {
  console.log(
    `REPRO run=${run} mode=${mode} req=${req} seq=${seq} ${extra}`.trim(),
  );
}

export default {
  async fetch(
    request: Request,
    env: unknown,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);
    const mode = url.pathname.replace(/^\//, "") || "sync";
    const run = url.searchParams.get("run") ?? "norun";
    const req = url.searchParams.get("req") ?? "0";

    switch (mode) {
      case "sync": {
        // Purely synchronous: no await, no I/O, no waitUntil. Returns immediately.
        log(run, mode, req, 1);
        log(run, mode, req, 2);
        return new Response(`ok sync run=${run} req=${req}\n`);
      }

      case "async-timer": {
        // Awaits a timer (yields to the event loop), like "await" case.
        log(run, mode, req, 1);
        await new Promise((r) => setTimeout(r, 50));
        log(run, mode, req, 2);
        return new Response(`ok async-timer run=${run} req=${req}\n`);
      }

      case "async-fetch": {
        // Awaits a real subrequest (like "await D1").
        log(run, mode, req, 1);
        try {
          await fetch("https://cloudflare.com/cdn-cgi/trace");
        } catch {}
        log(run, mode, req, 2);
        return new Response(`ok async-fetch run=${run} req=${req}\n`);
      }

      case "async-microtask": {
        // Awaits an already-resolved promise: a microtask turn but no real I/O.
        log(run, mode, req, 1);
        await Promise.resolve();
        log(run, mode, req, 2);
        return new Response(`ok async-microtask run=${run} req=${req}\n`);
      }

      case "sync-waituntil": {
        // Synchronous response, but schedules background work via waitUntil.
        log(run, mode, req, 1);
        log(run, mode, req, 2);
        ctx.waitUntil(new Promise((r) => setTimeout(r, 50)));
        return new Response(`ok sync-waituntil run=${run} req=${req}\n`);
      }

      default:
        return new Response(`unknown mode: ${mode}\n`, { status: 404 });
    }
  },
};
