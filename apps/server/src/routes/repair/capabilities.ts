import { Router } from "express";
import { assertAppRequest } from "@/utils/mcp/control";
import { success } from "@/lib/responseFormat";

// ACT: 能力清单。让用户在点"修复"之前就知道能修到什么程度，避免修不好还反复尝试。
// 这份清单与 utils/repair/checks.ts 的判定一一对应，改动检测逻辑时必须同步更新。

const autoFixable = [
  { id: "model.rename", title: "模型 ID 拼错", detail: "按相似度找到最接近的已声明模型，改配置即可", scope: ["text", "media"] },
  { id: "model.type", title: "模型分类登记错误", detail: "把被登记为文本/图像的模型改到正确分类", scope: ["media"] },
  { id: "model.label", title: "模型显示名错乱", detail: "修正供应商里的模型名称", scope: ["media"] },
  { id: "text.apiUrl", title: "API 地址不规范", detail: "补全或去掉多余的 /v1、清理查询参数", scope: ["text"] },
  { id: "text.protocol", title: "连接协议选错", detail: "在 OpenAI Chat / Responses / Anthropic Messages 之间切换", scope: ["text"] },
  { id: "text.headers", title: "认证请求头缺失或多余", detail: "补上 Authorization / x-api-key，或删掉冲突的旧头", scope: ["text"] },
  { id: "text.limits", title: "上下文与输出上限配置错误", detail: "按模型库真实值修正，避免请求被上游拒绝", scope: ["text"] },
  { id: "text.addModel", title: "供应商缺少模型声明", detail: "把上游实际存在的模型补进本地列表", scope: ["text"] },
];

const guidedOnly = [
  { id: "error.auth", title: "密钥无效或被禁用", detail: "需要你重新生成密钥，客户端不能代填", scope: ["text", "media"] },
  { id: "error.permission", title: "账号未开通该模型", detail: "分组权限只能在服务商控制台调整", scope: ["text", "media"] },
  { id: "error.quota", title: "余额或额度不足", detail: "改配置不会恢复，需要充值或换密钥", scope: ["text", "media"] },
  { id: "error.rate", title: "被限流", detail: "降低并发或稍后重试", scope: ["text", "media"] },
  { id: "error.network", title: "网络不可达或证书问题", detail: "需要检查代理、DNS 与系统时间", scope: ["text", "media"] },
  { id: "error.context", title: "上下文超出上限", detail: "减少附件或换更大的模型", scope: ["text"] },
  { id: "error.capability", title: "请求参数超出模型能力", detail: "按接入文档的能力约束调整分辨率/时长/比例", scope: ["media"] },
  { id: "error.path", title: "接口路径不存在", detail: "多数字段能自动纠正，少数需要你确认服务商文档", scope: ["text", "media"] },
];

const notFixable = [
  { id: "upstream.down", title: "上游服务宕机", detail: "只能等待服务恢复", scope: ["text", "media"] },
  { id: "upstream.breaking", title: "上游接口结构改版", detail: "供应商适配器需要重写，属于代码改动，需人工或 AI 改源码后确认", scope: ["media"] },
  { id: "account.banned", title: "账号被封禁", detail: "联系服务商", scope: ["text", "media"] },
];

export default Router().get("/", (req, res) => {
  assertAppRequest(req);
  res.json(success({
    autoFixable,
    guidedOnly,
    notFixable,
    // ACT: 媒体供应商的源码级重写能力单独标注，属于高风险动作，默认不开启。
    sourceRewrite: { available: true, risk: "high", detail: "可让 AI 重写供应商适配器源码，但必须由你确认后才会写入" },
    // ACT: 明确声明不会发生成请求，符合"零额度验证"的约束。
    guarantee: "诊断与修复只读取模型目录与本地配置，不提交任何生成任务，不消耗生成额度。",
  }));
});
