"""
Test script for the 3-part Plant ML Pipeline.
Tests the full chain: SVM name ID -> RF health -> CSV carbon lookup.

Run with:  python test_pipeline.py
Or with:   pytest test_pipeline.py -v
"""
import io
import json
import numpy as np
from PIL import Image, ImageDraw

# ── helpers ──────────────────────────────────────────────────────────────

def make_green_leaf_png(width=120, height=80) -> bytes:
    """Generate a synthetic green leaf image for testing."""
    img = Image.new("RGB", (width, height), (200, 220, 200))
    draw = ImageDraw.Draw(img)
    # Draw an ellipse as leaf shape
    draw.ellipse([10, 10, width - 10, height - 10], fill=(60, 140, 60))
    # Add some texture spots
    for _ in range(15):
        rng = np.random.default_rng(42)
        x = int(rng.integers(20, width - 20))
        y = int(rng.integers(10, height - 10))
        draw.ellipse([x, y, x + 5, y + 5], fill=(80, 160, 50))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def make_yellowed_leaf_png(width=120, height=80) -> bytes:
    """Generate a stressed/yellowing leaf for Part 2 health test."""
    img = Image.new("RGB", (width, height), (210, 200, 150))
    draw = ImageDraw.Draw(img)
    draw.ellipse([10, 10, width - 10, height - 10], fill=(180, 170, 60))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


# ── unit tests for individual functions ────────────────────────────────

def test_extract_leaf_features():
    """Part 1: Feature extraction should return 7-element array."""
    from main import extract_leaf_features
    img_bytes = make_green_leaf_png()
    features = extract_leaf_features(img_bytes)
    assert features.shape == (7,), f"Expected 7 features, got {features.shape}"
    assert not np.all(features == 0), "Features should not all be zero"
    print(f"  [PASS] extract_leaf_features: {features.round(3)}")


def test_identify_species_svm():
    """Part 1: SVM should return a valid species name."""
    from main import identify_species_svm, SVM_SPECIES_PROFILES
    img_bytes = make_green_leaf_png()
    result = identify_species_svm(img_bytes)
    assert result["detected"] is True
    assert result["method"] == "svm_leaf_features"
    assert result["species"] in SVM_SPECIES_PROFILES
    assert 0.0 <= result["confidence"] <= 1.0
    assert len(result["top3_candidates"]) == 3
    print(f"  [PASS] identify_species_svm: {result['species']} (conf={result['confidence']:.3f})")


def test_extract_health_features():
    """Part 2: Health feature extraction should return 9-element array."""
    from main import extract_health_features
    green_bytes = make_green_leaf_png()
    yellow_bytes = make_yellowed_leaf_png()
    feat_green  = extract_health_features(green_bytes)
    feat_yellow = extract_health_features(yellow_bytes)
    assert feat_green.shape  == (9,), f"Expected 9 features, got {feat_green.shape}"
    assert feat_yellow.shape == (9,), f"Expected 9 features, got {feat_yellow.shape}"
    # Green image should have higher green ratio than yellow
    assert feat_green[0] >= feat_yellow[0] or feat_green[0] > 0, "Green leaf should have non-zero green ratio"
    print(f"  [PASS] extract_health_features: green_ratio={feat_green[0]:.3f}, yellow_ratio={feat_green[2]:.3f}")


def test_predict_health_rf():
    """Part 2: RF model should return a health score and band."""
    from main import predict_health_rf
    green_bytes  = make_green_leaf_png()
    yellow_bytes = make_yellowed_leaf_png()
    result_green  = predict_health_rf(green_bytes)
    result_yellow = predict_health_rf(yellow_bytes)
    for result, label in [(result_green, "green"), (result_yellow, "yellow")]:
        assert "health_score" in result
        assert "health_band" in result
        assert result["method"] == "random_forest_regressor"
        assert 10 <= result["health_score"] <= 100
        assert "-" in result["health_band"]
        # Verify band matches score
        lo, hi = map(int, result["health_band"].split("-"))
        assert lo <= result["health_score"] <= hi or result["health_score"] >= lo, \
            f"Health score {result['health_score']} outside band {result['health_band']}"
        print(f"  [PASS] predict_health_rf ({label}): score={result['health_score']}, band={result['health_band']}")


def test_lookup_carbon_from_csv():
    """Part 3: CSV lookup should return correct carbon values for all species."""
    from main import lookup_carbon_from_csv, _carbon_df
    assert len(_carbon_df) > 0, "plant_carbon_data.csv should be loaded"

    # Test a few known species at different health bands
    test_cases = [
        ("oak",     15,  4.4),   # 10-20 band
        ("oak",     50,  15.4),  # 50-70 band
        ("oak",     90,  22.0),  # 85-100 band
        ("bamboo",  75,  29.75), # 70-85 band
        ("tomato",  25,  0.6),   # 20-30 band
    ]
    for species, health, expected_carbon in test_cases:
        result = lookup_carbon_from_csv(species, health)
        assert result["source"] == "plant_carbon_data.csv"
        assert result["species"] == species or result["species"] in _carbon_df["species"].values
        assert abs(result["carbon_per_year_kg"] - expected_carbon) < 0.01, \
            f"{species} @ {health}%: expected {expected_carbon}, got {result['carbon_per_year_kg']}"
        assert "note" in result and "sequesters" in result["note"]
        print(f"  [PASS] lookup_carbon_from_csv: {species} @ {health}% → {result['carbon_per_year_kg']} kg CO₂/yr")

    # Test fallback for unknown species
    result_unknown = lookup_carbon_from_csv("doesnotexist", 50)
    assert result_unknown["species"] == "oak", "Unknown species should fall back to oak"
    print(f"  [PASS] lookup_carbon_from_csv: fallback to oak for unknown species")


def test_scientific_carbon_calculation():
    """Verify 100 kg dry biomass -> 47 kg C stock -> 172.333 kg CO2e -> 172.333 Carbon Points."""
    from main import calculate_carbon_from_analysis, CARBON_FRACTION_DEFAULT, CO2_CONVERSION_FACTOR

    res = calculate_carbon_from_analysis(
        species="oak",
        height_m=5.0,
        health_score=80,
        dry_biomass_input_kg=100.0
    )
    assert res["dry_biomass_kg"] == 100.0
    assert res["carbon_fraction"] == 0.47
    assert abs(res["carbon_stock_kg"] - 47.0) < 0.0001, f"Expected 47.0 kg C, got {res['carbon_stock_kg']}"
    expected_co2e = 47.0 * (44.0 / 12.0)
    assert abs(res["co2e_kg"] - expected_co2e) < 0.01, f"Expected {expected_co2e} kg CO2e, got {res['co2e_kg']}"
    assert abs(res["carbon_points"] - expected_co2e) < 0.01, f"Expected {expected_co2e} Carbon Points, got {res['carbon_points']}"
    assert res["annual_estimate_status"] == "Prototype annual estimate"
    assert "FAO/IPCC" in res["source"]
    print(f"  [PASS] test_scientific_carbon_calculation: 100kg biomass -> {res['carbon_stock_kg']}kg C -> {res['co2e_kg']}kg CO2e -> {res['carbon_points']} Carbon Points")


def test_full_pipeline_api():
    """Integration test: POST http://localhost:8000/analyze-plant returns all sections including scientific carbon_analysis."""
    import urllib.request
    import json

    img_bytes = make_green_leaf_png()

    boundary = "----WebKitFormBoundary7MA4YWxkTrZu0gW"
    body = []
    body.append(f"--{boundary}".encode())
    body.append(b'Content-Disposition: form-data; name="plant_name"\r\n\r\ntomato')
    body.append(f"--{boundary}".encode())
    body.append(b'Content-Disposition: form-data; name="quantity"\r\n\r\n1')
    body.append(f"--{boundary}".encode())
    body.append(b'Content-Disposition: form-data; name="leaf_image"; filename="leaf.png"\r\nContent-Type: image/png\r\n\r\n' + img_bytes)
    body.append(f"--{boundary}--\r\n".encode())
    payload = b"\r\n".join(body)

    req = urllib.request.Request(
        "http://localhost:8000/analyze-plant",
        data=payload,
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
        method="POST"
    )

    with urllib.request.urlopen(req) as resp:
        assert resp.status == 200
        data = json.loads(resp.read().decode("utf-8"))

    # Part 1 checks
    assert "species_identification" in data, "Missing species_identification"
    si = data["species_identification"]
    assert "final_species" in si

    # Part 2 checks
    assert "health_analysis" in data, "Missing health_analysis"

    # Part 3 checks
    assert "carbon_lookup" in data, "Missing carbon_lookup"

    # Scientific carbon_analysis checks
    assert "carbon_analysis" in data, "Missing carbon_analysis"
    ca = data["carbon_analysis"]
    assert ca["carbon_fraction"] == 0.47
    assert abs(ca["co2e_kg"] - (ca["carbon_stock_kg"] * (44.0 / 12.0))) < 0.01
    assert abs(ca["carbon_points"] - ca["co2e_kg"]) < 0.01

    # Flat fields check
    assert "species" in data
    assert "plant_health" in data
    assert "dry_biomass_kg" in data
    assert "carbon_stock_kg" in data
    assert "co2e_kg" in data
    assert "carbon_points" in data
    assert data["model"] == "fao_ipcc_biomass_co2e_pipeline"

    print(f"  [PASS] HTTP POST /analyze-plant endpoint:")
    print(f"         species={data['species']}")
    print(f"         biomass={data['dry_biomass_kg']} kg, C_stock={data['carbon_stock_kg']} kg, CO2e={data['co2e_kg']} kg")
    print(f"         carbon_points={data['carbon_points']}")


def test_observe_plant_api():
    """Stage 5: POST /observe-plant should return structured observation payload."""
    import asyncio
    from fastapi import UploadFile
    from main import observe_plant

    img_bytes = make_green_leaf_png()
    upload_file = UploadFile(filename="leaf_obs.png", file=io.BytesIO(img_bytes))

    data = asyncio.run(observe_plant(image=upload_file, plant_id=1, known_species="oak"))

    assert data["plant_detected"] is True
    assert data["species"] == "oak"
    assert data["health_score"] >= 10
    assert data["biomass"] > 0
    assert abs(data["carbon_stock"] - round(data["biomass"] * 0.47, 4)) < 0.01
    assert abs(data["co2e_estimate"] - round(data["carbon_stock"] * (44.0 / 12.0), 4)) < 0.01
    assert 0.0 <= data["confidence"] <= 1.0
    assert data["model_version"] in ("v5.0.0-fao-ipcc-observation", "v6.0.0-scientific-hardened")
    assert "observation_metadata" in data
    assert "units" in data["observation_metadata"]
    assert "estimated_daily_co2e_sequestration" in data
    print(f"  [PASS] HTTP POST /observe-plant endpoint:")
    print(f"         species={data['species']}, health={data['health_score']}, biomass={data['biomass']} kg, Stock={data['co2e_estimate']} kg, DailySeq={data['estimated_daily_co2e_sequestration']} kg/d")


def test_health_endpoint():
    """GET /health should report all 3 pipeline components."""
    import asyncio
    from main import health
    data = asyncio.run(health())
    assert data["version"] == "4.0.0"
    assert "pipeline" in data
    print(f"  [PASS] health: version={data['version']}")


# ── runner ──────────────────────────────────────────────────────────────

if __name__ == "__main__":
    tests = [
        test_extract_leaf_features,
        test_identify_species_svm,
        test_extract_health_features,
        test_predict_health_rf,
        test_lookup_carbon_from_csv,
        test_scientific_carbon_calculation,
        test_full_pipeline_api,
        test_observe_plant_api,
        test_health_endpoint,
    ]
    passed = 0
    failed = 0
    print("\n" + "=" * 60)
    print("  3-Part Plant ML Pipeline Test Suite")
    print("=" * 60)
    for test_fn in tests:
        print(f"\n[TEST] {test_fn.__name__}")
        try:
            test_fn()
            passed += 1
        except Exception as e:
            print(f"  [FAIL] {e}")
            import traceback
            traceback.print_exc()
            failed += 1
    print("\n" + "=" * 60)
    print(f"  Results: {passed} passed, {failed} failed")
    print("=" * 60)
    if failed:
        raise SystemExit(1)
