import type { MetadataRoute } from "next";
import { SITE_URL } from "./site";

// 検索、AIの回答、学習のどのクローラも拒否しない。掲載しないページは、各ページのnoindexで伝える(取得を拒否すると読まれない)。
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/" },
    sitemap: new URL("/sitemap.xml", SITE_URL).href,
  };
}
