import {
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  mixin,
  type NestInterceptor,
  type Type,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Request } from "express";
import type { Observable } from "rxjs";

import { CloudInbox } from "./cloud-inbox.js";
import type { UploadedMultipartFile } from "./uploads.types.js";

/**
 * One uploaded file under "file", however it travelled: a multipart request (direct HTTP), or a JSON
 * body naming a file the mini program left in the cloud inbox (WeChat cloud hosting). Either way the
 * handler reads it with @UploadedFile() and the other fields with @Body().
 */
export const UploadFileInterceptor = (maxBytes: number): Type<NestInterceptor> => {
  const Multipart = FileInterceptor("file", { limits: { fileSize: maxBytes } });

  @Injectable()
  class UploadFileMixin implements NestInterceptor {
    private readonly multipart: NestInterceptor = new Multipart();

    constructor(@Inject(CloudInbox) private readonly inbox: CloudInbox) {}

    async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
      const request = context.switchToHttp().getRequest<Request & { file?: UploadedMultipartFile }>();
      const body: unknown = request.body;
      if (request.is("multipart/form-data") || typeof body !== "object" || body === null || !("fileId" in body) || typeof body.fileId !== "string") {
        return this.multipart.intercept(context, next);
      }
      const { fileId, ...fields } = body;
      request.file = await this.inbox.take(fileId, maxBytes);
      // Handlers validate the remaining fields strictly; the file id is not one of theirs.
      request.body = fields;
      return next.handle();
    }
  }

  return mixin(UploadFileMixin);
};
