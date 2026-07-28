<?php

use App\Http\Controllers\Api\ActivityController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\ChatController;
use App\Http\Controllers\Api\FavoritesController;
use App\Http\Controllers\Api\FriendshipController;
use App\Http\Controllers\Api\MediaListController;
use App\Http\Controllers\Api\RecommendationHistoryController;
use App\Http\Controllers\Api\UserController;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

Route::middleware('auth:sanctum')->group(function () {
    Route::get('/user', function (Request $request) {
        return $request->user();
    });
});

// --- Public reads (profiles, community feed, shareable lists, chat history) ---

Route::get('/favorites', [FavoritesController::class, 'index']);

Route::get('/lists/{id}', [MediaListController::class, 'show']);

Route::get('/friendships', [FriendshipController::class, 'index']);

Route::get('/activities', [ActivityController::class, 'index']);
Route::get('/users/{id}/activities', function ($id) {
    return App\Models\Activity::where('user_id', $id)
        ->orderBy('created_at', 'desc')
        ->limit(20)
        ->get();
});

Route::get('/chat/{room_id}', [ChatController::class, 'index']);

Route::get('/users/search', function (Request $request) {
    $query = $request->query('query');
    return App\Models\User::where('name', 'LIKE', "%{$query}%")
        ->orWhere('email', 'LIKE', "%{$query}%")
        ->limit(10)
        ->get();
});

Route::get('/users/{id}', function ($id) {
    return App\Models\User::with(['lists', 'favorites'])->findOrFail($id);
});

Route::get('/users/{id}/friends', function ($id) {
    $user = App\Models\User::findOrFail($id);
    return response()->json($user->friends());
});

// Auth / user sync — called server-to-server by Node before any app_session
// cookie exists, so these stay outside the app.auth gate.
Route::post('/auth/register', [AuthController::class, 'register']);
Route::post('/auth/login', [AuthController::class, 'login']);
Route::post('/auth/sync-spotify', [AuthController::class, 'syncSpotifyUser']);
Route::post('/auth/sync-google', [AuthController::class, 'syncGoogleUser']);

// --- Everything below acts on/reveals data belonging to a specific user, so
// it requires the "app_session" cookie set after login (see ResolveAppUser). ---

Route::middleware('app.auth')->group(function () {
    Route::post('/favorites', [FavoritesController::class, 'store']);
    Route::delete('/favorites/{id}', [FavoritesController::class, 'destroy']);

    Route::get('/lists', [MediaListController::class, 'index']);
    Route::post('/lists', [MediaListController::class, 'store']);
    Route::put('/lists/{id}', [MediaListController::class, 'update']);
    Route::delete('/lists/{id}', [MediaListController::class, 'destroy']);
    Route::post('/lists/{id}/items', [MediaListController::class, 'addItem']);
    Route::delete('/lists/{id}/items/{itemId}', [MediaListController::class, 'removeItem']);
    Route::post('/lists/{id}/collaborators', [MediaListController::class, 'addCollaborator']);
    Route::delete('/lists/{id}/collaborators', [MediaListController::class, 'removeCollaborator']);

    Route::get('/friendships/pending', [FriendshipController::class, 'pending']);
    Route::post('/friendships', [FriendshipController::class, 'store']);
    Route::put('/friendships/{id}', [FriendshipController::class, 'update']);
    Route::delete('/friendships/{id}', [FriendshipController::class, 'destroy']);

    Route::post('/activities', [ActivityController::class, 'store']);

    Route::post('/chat/{room_id}', [ChatController::class, 'store']);

    Route::get('/recommendations/history', [RecommendationHistoryController::class, 'index']);
    Route::post('/recommendations/history', [RecommendationHistoryController::class, 'storeBatch']);

    Route::get('/users/suggestions', [UserController::class, 'suggestions']);

    Route::post('/auth/sync-letterboxd', [AuthController::class, 'syncLetterboxd']);
});
