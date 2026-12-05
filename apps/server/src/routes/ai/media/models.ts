import { Router } from "express";
import { z } from "zod";
import { validateFields } from "@/lib/middleware";
import { success } from "@/lib/responseFormat";
import u from "@/utils";

export default Router().get("/", validateFields({
  providerId: z.string().max(96).optional(), modelId: z.string().max(256).optional(),
}, "query"), async (req, res) => {
  const { providerId, modelId } = req.query;
  const selection = typeof providerId === "string" && typeof modelId === "string" ? { providerId, modelId } : undefined;
  res.set("Cache-Control", "no-store").json(success(await u.mediaGeneration.listMediaModels(selection)));
});
