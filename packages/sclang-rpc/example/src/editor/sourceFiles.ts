import {
  FilePermission,
  FileSystemProviderCapabilities,
  FileSystemProviderError,
  FileSystemProviderErrorCode,
  FileType,
  type IFileSystemProviderWithFileReadWriteCapability,
  type IStat,
} from "@codingame/monaco-vscode-files-service-override";
import type { URI } from "@codingame/monaco-vscode-api/vscode/vs/base/common/uri";
import { currentClient } from "../connection";

const none = () => ({ dispose() {} });

const readOnly = () => FileSystemProviderError.create("read-only", FileSystemProviderErrorCode.NoPermissions);

/** The .sc files of the class library and of the quarks, read-only, through source.read. */
export class SourceFileSystem implements IFileSystemProviderWithFileReadWriteCapability {
  readonly capabilities =
    FileSystemProviderCapabilities.FileReadWrite |
    FileSystemProviderCapabilities.Readonly |
    FileSystemProviderCapabilities.PathCaseSensitive;
  readonly onDidChangeCapabilities = none;
  readonly onDidChangeFile = none;
  private texts = new Map<string, Promise<Uint8Array>>();

  watch() {
    return none();
  }

  async stat(resource: URI): Promise<IStat> {
    const bytes = await this.readFile(resource);
    return { type: FileType.File, ctime: 0, mtime: 0, size: bytes.length, permissions: FilePermission.Readonly };
  }

  readFile(resource: URI): Promise<Uint8Array> {
    let bytes = this.texts.get(resource.path);
    if (!bytes) {
      const client = currentClient();
      const request = !resource.path.endsWith(".sc")
        ? Promise.reject(new Error("not a class file"))
        : client
          ? client.request("source.read", { path: resource.path })
          : Promise.reject(new Error("sclang is not connected"));
      bytes = request.then(
        (text) => new TextEncoder().encode(text),
        (error) => {
          this.texts.delete(resource.path);
          throw FileSystemProviderError.create(String(error), FileSystemProviderErrorCode.FileNotFound);
        },
      );
      this.texts.set(resource.path, bytes);
    }
    return bytes;
  }

  async writeFile(): Promise<void> {
    throw readOnly();
  }

  async mkdir(): Promise<void> {
    throw readOnly();
  }

  async readdir(): Promise<[string, FileType][]> {
    return [];
  }

  async delete(): Promise<void> {
    throw readOnly();
  }

  async rename(): Promise<void> {
    throw readOnly();
  }
}
