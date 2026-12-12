import type { MetadataRoute } from "next";
import { INDEXED_PATHS, SITE_URL } from "./site";

export default function sitemap(): MetadataRoute.Sitemap {
  return INDEXED_PATHS.map((path) => ({ url: new URL(path, SITE_URL).href }));
}
