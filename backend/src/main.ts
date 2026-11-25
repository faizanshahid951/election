import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { NestFactory } from '@nestjs/core';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { json, urlencoded } from 'express';
import { AppModule } from './app.module';
import { corsOrigin } from './config/env';
import { PrismaService } from './prisma/prisma.service';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.useWebSocketAdapter(new IoAdapter(app));
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(json({ limit: '1mb' }));
  app.use(urlencoded({ extended: true, limit: '1mb' }));
  app.enableCors({ origin: corsOrigin(), credentials: true });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.get(PrismaService).enableShutdownHooks(app);
  app.enableShutdownHooks();

  if (process.env.NODE_ENV !== 'production') {
    const spec = new DocumentBuilder().setTitle('Election Command API').setVersion('3').addBearerAuth().build();
    SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, spec));
  }

  const port = process.env.PORT || 3000;
  await app.listen(port);
  console.log(`[Election Command Backend] Running on http://localhost:${port}`);
}

bootstrap();
