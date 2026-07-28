<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\RecommendationHistory;
use Illuminate\Http\Request;

class RecommendationHistoryController extends Controller
{
    /**
     * Get the latest recommendations for the logged-in user (private).
     */
    public function index(Request $request)
    {
        $recommendations = RecommendationHistory::where('user_id', $request->user()->id)
            ->orderBy('created_at', 'desc')
            ->limit(30)
            ->get();

        return response()->json($recommendations);
    }

    /**
     * Store multiple recommendations history records for the logged-in user.
     */
    public function storeBatch(Request $request)
    {
        $request->validate([
            'recommendations' => 'required|array',
            'recommendations.*.type' => 'required|string',
            'recommendations.*.titulo' => 'required|string',
        ]);

        $userId = $request->user()->id;
        $inserted = [];

        foreach ($request->recommendations as $rec) {
            $inserted[] = RecommendationHistory::create([
                'user_id' => $userId,
                'type' => $rec['tipo'] ?? $rec['type'] ?? 'movie',
                'title' => $rec['titulo'] ?? $rec['title'],
                'subtitle' => $rec['subtitulo'] ?? $rec['subtitle'] ?? null,
                'image_url' => $rec['image_url'] ?? null,
                'external_id' => $rec['external_id'] ?? null,
                'reason' => $rec['motivo'] ?? $rec['reason'] ?? null,
            ]);
        }

        return response()->json(['message' => 'Recommendations saved successfully', 'saved' => count($inserted)], 201);
    }
}
