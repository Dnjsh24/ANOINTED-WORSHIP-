import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { importSongRequest } from "@/lib/server/song-import";
import { RequestBodyError } from "@/lib/server/request-body";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    return await importSongRequest(req);
  } catch (err) {
    if (err instanceof RequestBodyError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    const message = err instanceof Error ? err.message : "Import failed.";
    const status = err instanceof DOMException && err.name === "TimeoutError" ? 504 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
