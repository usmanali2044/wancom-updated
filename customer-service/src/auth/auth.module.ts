import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { MailModule } from '../mail/mail.module';
import { AuthController } from './auth.controller';
import { PasswordSetupService } from './password-setup.service';
import { AuthService } from './auth.service';
import { customerJwtOptions, customerJwtSecret } from './jwt-options';
import { JwtStrategy } from './jwt.strategy';

@Module({
  imports: [
    MailModule,
    PassportModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: customerJwtSecret(config),
        signOptions: {
          ...customerJwtOptions,
          algorithm: 'HS256',
          expiresIn: (config.get<string>('JWT_EXPIRES_IN') ?? '15m') as `${number}m`,
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, PasswordSetupService],
  exports: [AuthService, PasswordSetupService],
})
export class AuthModule {}
