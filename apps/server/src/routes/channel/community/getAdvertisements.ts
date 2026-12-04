import { Router } from "express";
import { success } from "@/lib/responseFormat";

// ACT: 纯本地版没有运营后台，直接返回空广告位，避免首页请求远端失败。
export default Router().get("/", (req, res) => res.json(success({
  banner: null,
  banners: [],
  bannerMode: "carousel",
  bannerInterval: 5,
  sidebar: [],
})));
