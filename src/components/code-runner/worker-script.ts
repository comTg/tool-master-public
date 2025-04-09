export const getWorkerScript = (code: string) => {
  return `
const formatOutput = (output) => {
  if (output === null) {
    return "null";
  }
  
  if (output === undefined) {
    return "undefined";
  }
  
  if (typeof output === "object") {
    // 处理DOM元素
    if (output instanceof HTMLElement) {
      return output.outerHTML;
    }
    
    try {
      return JSON.stringify(output, null, 2);
    } catch {
      return String(output);
    }
  }
  
  return String(output);
};
const formatArgs = (args) => {
  if (!args) return '';
  return args?.map(arg => formatOutput(arg)).join(" ");
};

const originalConsoleLog = console.log;
const originalConsoleInfo = console.info;
const originalConsoleWarn = console.warn;
const originalConsoleError = console.error;
const originalSetTimeout = setTimeout;

console.log = function(...args) {
  originalConsoleLog.apply(console, args);
  self.postMessage({ type: "log", content: formatArgs(args) })
};
console.info = function(...args) {
  originalConsoleInfo.apply(console, args);
  self.postMessage({ type: "info", content: formatArgs(args) })
};
console.warn = function(...args) {
  originalConsoleWarn.apply(console, args);
  self.postMessage({ type: "warn", content: formatArgs(args) })
};
console.error = function(...args) {
  originalConsoleError.apply(console, args);
  self.postMessage({ type: "error", content: formatArgs(args) })
};

self.onmessage = async function(e) {

  let pendingTasks = 0;
  let checkIntervalId = null;
  setTimeout = function(callback, delay) {
    pendingTasks++;
    return originalSetTimeout(() => {
      callback();
      pendingTasks--;
      checkCompletion();
    }, delay)
  }

  const originalFetch = fetch;
  fetch = function(...args) {
      pendingTasks++;
      return originalFetch(...args).finally(() => {
          pendingTasks--;
          checkCompletion();
      });
  };


  // 检查是否所有任务完成
  function checkCompletion() {
    if (pendingTasks === 0) {
        checkIntervalId && clearInterval(checkIntervalId);
        self.postMessage({ type: 'result', content: 'completed' });
    }
  }


  try {
      // 将用户代码包装为 async 函数
      const userCode = async () => {
        ${code}
      };
      const result = await userCode();
      checkIntervalId = setInterval(checkCompletion, 100);
      self.postMessage({ type: "log", content: result })
  } catch (error) {
      self.postMessage({ error: error.message });
  } finally {
      // console.log = originalConsoleLog; // 恢复 console.log
      // console.info = originalConsoleInfo;
      // console.warn = originalConsoleWarn;
      // console.error = originalConsoleError;
      // 设置最大等待时间，避免无限挂起
      originalSetTimeout(() => {
        if (pendingTasks > 0) {
            self.postMessage({ type: 'result', content: '[警告：部分异步任务可能未完成]' });
        }
      }, 1000 * 10); // 设置超时
  }
}
  `;
};