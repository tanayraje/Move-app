import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Unsplash ranks generic "travel" shots by popularity, so a query like
// "Kerala travel" can return a photo from somewhere else entirely.
// The place comes first: search the place on its own, then looser queries,
// and prefer a photo whose text actually mentions the place.
type UnsplashPhoto = {
  urls?: { regular?: string };
  description?: string | null;
  alt_description?: string | null;
  location?: { name?: string | null; city?: string | null; country?: string | null } | null;
  tags?: { title?: string }[];
};

function mentionsPlace(photo: UnsplashPhoto, place: string) {
  const words = place.toLowerCase().split(/[\s,]+/).filter((w) => w.length > 2);
  const text = [
    photo.description,
    photo.alt_description,
    photo.location?.name,
    photo.location?.city,
    photo.location?.country,
    ...(photo.tags ?? []).map((t) => t.title),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return words.length > 0 && words.some((w) => text.includes(w));
}

async function findPlacePhoto(place: string, accessKey: string): Promise<string | null> {
  const queries = [place, `${place} landscape`, `${place} travel`];
  let firstAny: string | null = null;

  for (const query of queries) {
    const url = new URL("https://api.unsplash.com/search/photos");
    url.searchParams.set("query", query);
    url.searchParams.set("orientation", "landscape");
    url.searchParams.set("content_filter", "high");
    url.searchParams.set("per_page", "10");

    const res = await fetch(url, { headers: { Authorization: `Client-ID ${accessKey}` } });
    if (!res.ok) continue;

    const data = await res.json();
    const results: UnsplashPhoto[] = data?.results ?? [];
    const match = results.find((p) => p.urls?.regular && mentionsPlace(p, place));
    if (match?.urls?.regular) return match.urls.regular;

    // Remember the best plain-place result in case nothing mentions the place
    if (!firstAny) firstAny = results.find((p) => p.urls?.regular)?.urls?.regular ?? null;
  }

  return firstAny;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: corsHeaders,
    });
  }

  try {
    const { trip_id, destination } = await req.json();

    if (!trip_id || !destination) {
      return Response.json(
        { error: "trip_id and destination are required" },
        {
          status: 400,
          headers: corsHeaders,
        }
      );
    }

    const accessKey = Deno.env.get("UNSPLASH_ACCESS_KEY");
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");

    if (!accessKey) {
      return Response.json(
        { error: "Missing UNSPLASH_ACCESS_KEY" },
        {
          status: 500,
          headers: corsHeaders,
        }
      );
    }

    if (!supabaseUrl || !anonKey) {
      return Response.json(
        {
          error: "Missing SUPABASE_URL or SUPABASE_ANON_KEY",
        },
        {
          status: 500,
          headers: corsHeaders,
        }
      );
    }

    const image = await findPlacePhoto(destination, accessKey);
    // Use the caller's own JWT so row level security decides whether they may edit this trip.
    const supabase = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });

    const { error } = await supabase
      .from("trips")
      // Always record which place this cover was picked for, so the app
      // does not ask again on every visit. Keep the old photo if none found.
      .update(image ? { hero_image: image, hero_location: destination } : { hero_location: destination })
      .eq("id", trip_id);

    if (error) {
      console.error(error);
      return Response.json(
        { error: error.message },
        { status: 403, headers: corsHeaders }
      );
    }

    return Response.json({ trip_id, image }, { headers: corsHeaders });
  } catch (err) {
  console.error(err);

  return Response.json(
    {
      error: err instanceof Error ? err.message : "Unexpected error",
    },
    {
      status: 500,
      headers: corsHeaders,
    }
  );
}
});
