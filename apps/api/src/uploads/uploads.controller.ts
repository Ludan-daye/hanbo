import {
  Controller,
  Inject,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";

import { CurrentUser } from "../auth/current-user.decorator.js";
import type { AuthenticatedUser } from "../auth/auth.types.js";
import { AccessTokenGuard } from "../auth/access-token.guard.js";

import { UploadFileInterceptor } from "./upload-file.interceptor.js";
import { UploadsService } from "./uploads.service.js";
import type { UploadedMultipartFile, UploadResponse } from "./uploads.types.js";

export const maxUploadSizeBytes = 5 * 1024 * 1024;

@Controller("uploads")
export class UploadsController {
  constructor(
    @Inject(UploadsService) private readonly uploadsService: UploadsService,
  ) {}

  @Post()
  @UseGuards(AccessTokenGuard)
  @UseInterceptors(
    UploadFileInterceptor(maxUploadSizeBytes),
  )
  async upload(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: UploadedMultipartFile | undefined,
  ): Promise<UploadResponse> {
    return this.uploadsService.storeImage(file, user.userId);
  }
}
