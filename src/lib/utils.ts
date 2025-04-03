import { type ClassValue, clsx } from "clsx"
import { twMerge } from "tailwind-merge"

/**
 * 合并Tailwind类名的实用函数
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * 格式化文件大小
 * @param bytes 文件大小（字节）
 * @returns 格式化后的文件大小字符串
 */
export function formatFileSize(bytes: number): string {
  if (bytes === 0) return '0 Bytes';
  
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

/**
 * 生成随机ID
 * @returns 随机ID字符串
 */
export function generateId(): string {
  return Math.random().toString(36).substring(2, 9);
}

/**
 * 从文件名中提取文件扩展名
 * @param filename 文件名
 * @returns 文件扩展名
 */
export function getFileExtension(filename: string): string {
  return filename.split('.').pop() || '';
}

/**
 * 替换文件扩展名
 * @param filename 原文件名
 * @param newExtension 新扩展名
 * @returns 更新后的文件名
 */
export function replaceFileExtension(filename: string, newExtension: string): string {
  const parts = filename.split('.');
  if (parts.length === 1) return `${filename}.${newExtension}`;
  
  parts.pop();
  return `${parts.join('.')}.${newExtension}`;
}
