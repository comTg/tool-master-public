/**
 * 代码比对工具函数
 */

/**
 * 通过代码片段内容尝试检测编程语言
 * @param code 代码内容
 * @returns 检测到的语言类型或默认为"plaintext"
 */
export function detectLanguage(code: string): string {
  if (!code) return "plaintext";
  
  // 尝试通过文件扩展名语法特征检测语言
  if (code.includes("<html") || code.includes("<!DOCTYPE html>") || code.includes("</html>")) {
    return "html";
  }
  
  if (code.includes("<style") && code.includes("</style>")) {
    return "css";
  }
  
  if (code.includes("import React") || code.includes("useState") || 
      code.includes("import {") || code.includes("export default") || 
      code.includes("function") && code.includes("=>") && code.includes("props")) {
    if (code.includes("interface") || code.includes(": string") || code.includes("<T>")) {
      return "typescript";
    }
    return "javascript";
  }
  
  if (code.includes("const ") && code.includes("=>") && code.includes("let ") ||
      code.includes("function") && code.includes("{") && code.includes("return")) {
    return "javascript";
  }
  
  if (code.includes("class ") && code.includes("{") && code.includes("public ")) {
    if (code.includes("System.") || code.includes("void ")) {
      return "csharp";
    }
    
    if (code.includes("extends ") || code.includes("implements ")) {
      return "java";
    }
  }
  
  if (code.includes("def ") && code.includes(":") && code.includes("import ")) {
    return "python";
  }
  
  if (code.includes("#include") && code.includes("int main")) {
    return "cpp";
  }
  
  if (code.includes("{") && code.includes("}") && code.includes("\"") && 
      !code.includes("function") && !code.includes("class") && !code.includes("=>")) {
    return "json";
  }
  
  if (code.includes("# ") || code.includes("## ") || code.includes("*") && code.includes("**")) {
    return "markdown";
  }
  
  // CSS 检测
  if ((code.includes("{") && code.includes("}") && 
      (code.includes("color:") || code.includes("margin:") || code.includes("padding:")) &&
      !code.includes("function") && !code.includes("return"))) {
    return "css";
  }
  
  // JavaScript 默认情况
  if (code.includes("{") && code.includes("}") && code.includes(";")) {
    return "javascript";
  }
  
  // 默认为纯文本
  return "plaintext";
}

/**
 * 格式化代码的行数
 * @param code 代码内容
 * @returns 行数统计
 */
export function countLines(code: string): number {
  if (!code) return 0;
  return code.split('\n').length;
}

/**
 * 格式化时间戳为可读时间
 * @param timestamp 时间戳
 * @returns 格式化的时间字符串
 */
export function formatTimestamp(timestamp: number): string {
  return new Date(timestamp).toLocaleString();
} 