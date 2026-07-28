<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Favorite;
use App\Models\User;
use Illuminate\Http\Request;

class FavoritesController extends Controller
{
    public function index(Request $request)
    {
        $userId = $request->query('user_id');
        if (!$userId) return response()->json(['error' => 'user_id required'], 400);

        $favorites = Favorite::where('user_id', $userId)->latest()->get();
        return response()->json($favorites);
    }

    public function store(Request $request)
    {
        $validated = $request->validate([
            'type' => 'required|string',
            'position' => 'required|integer|min:1|max:4',
            'external_id' => 'required|string',
            'title' => 'required|string',
            'subtitle' => 'nullable|string',
            'image_url' => 'nullable|string',
        ]);

        $favorite = Favorite::updateOrCreate(
            [
                'user_id' => $request->user()->id,
                'type' => $validated['type'],
                'position' => $validated['position']
            ],
            $validated + ['user_id' => $request->user()->id]
        );

        return response()->json($favorite, 201);
    }

    public function destroy(Request $request, $id)
    {
        $favorite = Favorite::findOrFail($id);

        if ($favorite->user_id !== $request->user()->id) {
            return response()->json(['error' => 'Forbidden'], 403);
        }

        $favorite->delete();

        return response()->json(['message' => 'Removed from favorites']);
    }
}
