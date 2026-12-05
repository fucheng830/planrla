// Codex/Claude 的 markdown 会以本地磁盘路径(Windows 盘符/file://)引用生成图;
// 部分模型自发误写前导斜杠盘符形态(/C:/Users/...png),不剥斜杠会被浏览器
// 当成站点路径 → 404 破图。归一后映射到后端受控代理(/api/providers/local-image)。
// UNC(\\server\share)不支持:代理路由的斜杠归一会破坏 UNC 前缀,不映射。

/**
 * 把 markdown 图片 URL 中的本地磁盘路径归一并映射到受控代理;非本地路径原样返回。
 * 独立成纯函数以便单测:Markdown.tsx 整文件依赖 react-syntax-highlighter,node:test 无法直载。
 */
export function transformLocalImageUrl(url: string): string {
  // markdown 管线会先把反斜杠等字符百分号编码(%5C),解码后再判定
  let decoded = url;
  try {
    decoded = decodeURIComponent(url);
  } catch {
    /* 非法编码时保留原样 */
  }
  // 盘符前的前导斜杠(/C:/、//C:/)剥为标准盘符形态;lookahead 保证
  // //example.com/a.png(protocol-relative)与 /debug/x.png(站点相对)不受影响
  const stripped = decoded.replace(/^[\/\\]+(?=[a-zA-Z]:)/, '');
  const isLocalPath = /^[a-zA-Z]:[\\/]/.test(stripped) || decoded.startsWith('file://');
  if (!isLocalPath) return url;
  return `/api/providers/local-image?path=${encodeURIComponent(stripped)}`;
}
