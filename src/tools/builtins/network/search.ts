import { spawn } from "node:child_process";
import type { Tool, ToolCallContext } from "../../types/index.ts";
import { findBashPath } from "../../helpers/bash-env.ts";
import desc from "../../docs/search.md?raw";

interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

/**
 * 从搜狗搜索结果的 HTML 中提取标题、链接、摘要。
 * 搜狗在国内可直接访问，无需代理。
 * 每个结果块: <div class="vrwrap" id="sogou_vr_..._wrap_0">
 *   标题: <h3 class="vr-title"><a linkurl="真实URL">标题</a></h3>
 *   摘要: <p class="star-wiki">摘要</p>
 *   链接: <a class="citeLinkClass">URL</a>
 */
function parseSogouHTML(html: string): SearchResult[] {
  const results: SearchResult[] = [];

  // 分割每个 vrwrap 结果块
  const blocks = html.split(/<div[^>]*class="vrwrap[^"]*"[^>]*id="sogou_vr_[^"]*_wrap_\d+"[^>]*>/g);
  // blocks[0] 是垃圾内容，跳过
  for (let i = 1; i < blocks.length; i++) {
    if (results.length >= 10) break;
    const block = blocks[i];
    if (!block || block.length < 50) continue;

    // 提取标题: <h3 class="vr-title">...<a ...>标题</a>
    const titleMatch = block.match(/<h3[^>]*class="vr-title[^"]*"[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/);
    if (!titleMatch) continue;
    const title = titleMatch[1].replace(/<[^>]+>/g, "").replace(/<!\s*--\s*red_beg\s*-->/g, "").replace(/<!\s*--\s*red_end\s*-->/g, "").trim();
    if (!title) continue;

    // 提取真实 URL: 从 linkurl 属性中取（直接提供，无需搜狗跳转）
    // <a ... linkurl=http://www.weather.com.cn/ ...>
    let url = "";
    const linkurlMatch = block.match(/linkurl=(?:["'])?(https?:\/\/[^"'\s>]+)/);
    if (linkurlMatch) url = linkurlMatch[1];
    if (!url) {
      // 回退：从 citeLinkClass 中提取第二个 span 的文本
      const citeMatch = block.match(/class="citeLinkClass[^"]*"[^>]*>[\s\S]*?(https?:\/\/[^"'\s<]+)[^<]*<\/span>/);
      if (citeMatch) url = citeMatch[1].trim();
    }
    if (!url) continue;

    // 提取摘要: <p class="star-wiki">...</p>
    const snippetMatch = block.match(/<p[^>]*class="star-wiki[^"]*"[^>]*>([\s\S]*?)<\/p>/);
    let snippet = "";
    if (snippetMatch) {
      snippet = snippetMatch[1]
        .replace(/<[^>]+>/g, "")
        .replace(/<!\s*--\s*red_beg\s*-->/g, "")
        .replace(/<!\s*--\s*red_end\s*-->/g, "")
        .replace(/\s+/g, " ")
        .trim();
    }

    results.push({ title, url, snippet });
  }

  return results;
}

function sogouSearch(query: string): Promise<string> {
  const url = `https://www.sogou.com/web?query=${encodeURIComponent(query)}`;
  const bash = findBashPath() ?? "bash";
  const cmd = `curl -s --max-time 15 -H 'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' '${url}'`;

  return new Promise((resolve, reject) => {
    const child = spawn(bash, ["-c", cmd], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      shell: false,
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, 20_000);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf-8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf-8");
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`搜索超时`));
        return;
      }
      if (code !== 0) {
        reject(new Error(`curl 退出码: ${code}\n${stderr}`));
        return;
      }

      const results = parseSogouHTML(stdout);
      if (results.length === 0) {
        resolve(`未找到关于"${query}"的搜索结果。`);
        return;
      }

      const lines: string[] = [`🌐 搜索结果: "${query}"`, ""];
      for (let i = 0; i < Math.min(results.length, 10); i++) {
        const r = results[i];
        lines.push(`${i + 1}. ${r.title}`);
        lines.push(`   ${r.url}`);
        if (r.snippet) lines.push(`   ${r.snippet}`);
        lines.push("");
      }
      resolve(lines.join("\n").trim());
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

interface SearchArgs {
  query: string;
}

export const searchTool: Tool<SearchArgs, string> = {
  name: "search",
  description: "搜索互联网信息。详细用法见 search.md",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "搜索关键词" },
    },
    required: ["query"],
  },
  capabilities: { readOnly: true, scope: "network", latency: "slow" },
  async execute(args, _ctx: ToolCallContext) {
    const query = args.query;
    if (!query || !query.trim()) {
      return { data: "错误：搜索关键词不能为空。用法：search({ query: '关键词' })", isError: true };
    }
    try {
      return { data: await sogouSearch(query.trim()), isError: false };
    } catch (err) {
      return { data: `错误：搜索失败 - ${(err as Error).message}`, isError: true };
    }
  },
};
