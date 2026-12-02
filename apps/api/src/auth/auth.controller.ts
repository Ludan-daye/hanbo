import { BadRequestException, Body, Controller, Get, Header, Inject, Post, Req, UnauthorizedException, UseGuards } from "@nestjs/common";
import { z } from "zod";

import { API_ENV } from "../config/env.module.js";
import type { ApiEnv } from "../config/env.js";

import { sandboxAccount } from "@construction/domain";

import { isTestAccountCode } from "./test-accounts.js";

import { AllowIncompleteAccount } from "./account-onboarding.js";
import { AccessTokenGuard } from "./access-token.guard.js";
import { AuthService } from "./auth.service.js";
import {
  parseBindByInvitationRequest,
  parseRefreshTokenRequest,
  parseWechatLoginRequest
} from "./auth-body.parsers.js";
import { CurrentUser } from "./current-user.decorator.js";
import type {
  AuthenticatedUser,
  BindByInvitationResponse,
  LoginResponse,
  MeResponse,
  RefreshResponse,
  RequestMetadata,
  RequestWithAuthenticatedUser
} from "./auth.types.js";
import { wechatCloudIdentity } from "./wechat-cloud-identity.js";

const getHeaderValue = (
  headers: Record<string, string | string[] | undefined>,
  headerName: string
): string | undefined => {
  const value = headers[headerName];

  if (Array.isArray(value)) {
    return value[0];
  }

  return value;
};

const getRequestMetadata = (request: RequestWithAuthenticatedUser): RequestMetadata => ({
  ipAddress: request.ip ?? null,
  userAgent: getHeaderValue(request.headers, "user-agent") ?? null
});

@AllowIncompleteAccount()
@Controller("auth")
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    @Inject(API_ENV) private readonly env: ApiEnv
  ) {}

  @Post("wechat/login")
  @Header("Cache-Control", "no-store")
  async login(@Body() body: unknown, @Req() request: RequestWithAuthenticatedUser): Promise<LoginResponse> {
    // On WeChat cloud hosting the caller's identity arrives with the request. A request without it never
    // falls back to the code alone, and the code must name the same person, so neither can be forged by itself.
    if (this.env.WX_CLOUD_RUN) {
      const identity = wechatCloudIdentity(request.headers, this.env.WECHAT_APP_ID);
      if (identity === null) throw new UnauthorizedException({ message: "WECHAT_CLOUD_IDENTITY_MISSING" });
      if (!this.env.WX_CLOUD_SKIP_LOGIN_CODE_CHECK) {
        await this.authService.assertWechatCodeBelongsTo(parseWechatLoginRequest(body), identity.openid);
      }
      return this.authService.loginWithWechatIdentity(identity, getRequestMetadata(request));
    }
    return this.authService.loginWithWechatCode(parseWechatLoginRequest(body), getRequestMetadata(request));
  }

  @Post("refresh")
  @Header("Cache-Control", "no-store")
  async refresh(@Body() body: unknown, @Req() request: RequestWithAuthenticatedUser): Promise<RefreshResponse> {
    return this.authService.refreshAccessToken(parseRefreshTokenRequest(body), getRequestMetadata(request));
  }

  @Get("me")
  @Header("Cache-Control", "no-store")
  @UseGuards(AccessTokenGuard)
  async me(@CurrentUser() currentUser: AuthenticatedUser): Promise<MeResponse> {
    return this.authService.getMe(currentUser.userId);
  }

  @Post("test/login")
  @Header("Cache-Control", "no-store")
  async testLogin(@Body() body: unknown, @Req() request: RequestWithAuthenticatedUser): Promise<LoginResponse> {
    const parsed = z.object({ account: z.string() }).strict().safeParse(body);
    const account: string | null = parsed.success ? parsed.data.account : null;
    if (account === null || (!isTestAccountCode(account) && sandboxAccount(account) === undefined))
      throw new BadRequestException({ message: "INVALID_TEST_LOGIN_REQUEST" });
    // On cloud hosting nobody signs in unless WeChat names the caller, the test identities included:
    // a test sign-in asks for nothing else, so it must at least have come through the mini program.
    if (this.env.WX_CLOUD_RUN && wechatCloudIdentity(request.headers, this.env.WECHAT_APP_ID) === null)
      throw new UnauthorizedException({ message: "WECHAT_CLOUD_IDENTITY_MISSING" });
    return isTestAccountCode(account)
      ? this.authService.loginTestAccount(account, getRequestMetadata(request))
      : this.authService.loginSandboxAccount(account, getRequestMetadata(request));
  }

  @Post("logout")
  @UseGuards(AccessTokenGuard)
  async logout(@CurrentUser() currentUser: AuthenticatedUser): Promise<{ readonly status: "ok" }> {
    return this.authService.logout(currentUser);
  }

  @Post("bind")
  @UseGuards(AccessTokenGuard)
  async bind(
    @CurrentUser() currentUser: AuthenticatedUser,
    @Body() body: unknown
  ): Promise<BindByInvitationResponse> {
    return this.authService.bindByInvitation(currentUser, parseBindByInvitationRequest(body));
  }
}
