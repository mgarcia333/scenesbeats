<?php

namespace App\Support;

use Illuminate\Support\Facades\Cookie;
use Symfony\Component\HttpFoundation\Cookie as SymfonyCookie;

/**
 * Signs and verifies the "app_session" cookie that identifies the logged-in
 * user to the API. Node sets this cookie (in JS, see server/utils/appSession.js)
 * after a Spotify login; Laravel's own email/password login does the same
 * here so both flows are protected the same way. Both sides share the same
 * HMAC secret (APP_SESSION_SECRET / services.app_session.secret).
 */
class AppSession
{
    private const COOKIE_NAME = 'app_session';
    private const TTL_MINUTES = 30 * 24 * 60; // 30 days

    public static function sign(int $userId): ?string
    {
        $secret = config('services.app_session.secret');
        if (!$secret) {
            return null;
        }

        $expiresAt = (int) (microtime(true) * 1000) + (self::TTL_MINUTES * 60 * 1000);
        $payload = "{$userId}.{$expiresAt}";
        $signature = hash_hmac('sha256', $payload, $secret);

        return "{$payload}.{$signature}";
    }

    public static function verify(string $token): ?int
    {
        $secret = config('services.app_session.secret');
        if (!$secret) {
            return null;
        }

        $parts = explode('.', $token);
        if (count($parts) !== 3) {
            return null;
        }

        [$userId, $expiresAt, $signature] = $parts;

        if (!ctype_digit($userId) || !ctype_digit($expiresAt)) {
            return null;
        }

        if ((int) $expiresAt < (int) (microtime(true) * 1000)) {
            return null;
        }

        $expected = hash_hmac('sha256', "{$userId}.{$expiresAt}", $secret);

        return hash_equals($expected, $signature) ? (int) $userId : null;
    }

    public static function cookie(int $userId): ?SymfonyCookie
    {
        $token = self::sign($userId);
        if (!$token) {
            return null;
        }

        return Cookie::make(
            self::COOKIE_NAME,
            $token,
            self::TTL_MINUTES,
            '/',
            null,
            request()->isSecure(),
            true,  // httpOnly
            false,
            'lax'
        );
    }
}
