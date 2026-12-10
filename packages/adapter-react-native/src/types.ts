/**
 * 宿主注入的文件能力。方法名和调用形态对齐 @dr.pogodin/react-native-fs，
 * 本包不依赖那个库，也不读取 React Native。
 */
export interface ReactNativeLogDirEntry {
  name: string
  path: string
  size: number
  isFile?: () => boolean
}

export interface ReactNativeLogFs {
  mkdir(path: string): Promise<void>
  exists?(path: string): Promise<boolean>
  readDir(path: string): Promise<ReactNativeLogDirEntry[]>
  appendFile(filepath: string, contents: string, encoding?: string): Promise<void>
  unlink(path: string): Promise<void>
  /** 把临时 gzip 发布成最终 .xlogz。压缩维护才会调用。 */
  moveFile?(filepath: string, destPath: string): Promise<void>
}

/** 把源文件写成 gzip 文件。由宿主提供，SDK 不绑定具体实现。 */
export type ReactNativeGzipFile = (sourcePath: string, destinationPath: string) => Promise<void>
