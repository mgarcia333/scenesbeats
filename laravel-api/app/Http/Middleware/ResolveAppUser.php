<?php

namespace App\Http\Middleware;

use App\Models\User;
use App\Support\AppSession;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Symfony\Component\HttpFoundation\Response;

/**
 * Authenticates the request using the "app_session" cookie (see
 * App\Support\AppSession). Node is the only party that verifies identity via
 * Spotify OAuth, so Laravel trusts this HMAC-signed cookie instead of any
 * client-supplied user id. Aborts with 401 if missing/invalid.
 */
class ResolveAppUser
{
    public function handle(Request $request, Closure $next): Response
    {
        $token = $request->cookie('app_session');
        $userId = $token ? AppSession::verify($token) : null;
        $user = $userId ? User::find($userId) : null;

        if (!$user) {
            return response()->json(['error' => 'Unauthenticated.'], 401);
        }

        Auth::setUser($user);

        return $next($request);
    }
}
