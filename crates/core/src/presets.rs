use crate::model::{ArtboardMode, ArtboardSpec, Unit};

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ArtboardPreset {
    pub id: &'static str,
    pub name: &'static str,
    pub width_mm: f32,
    pub height_mm: f32,
    pub unit: Unit,
    pub bleed_mm: f32,
    pub safe_mm: f32,
    pub dpi: u32,
    pub category: &'static str,
}

pub const ARTBOARD_PRESETS: [ArtboardPreset; 12] = [
    ArtboardPreset {
        id: "a4-portrait",
        name: "A4 Portrait",
        width_mm: 210.0,
        height_mm: 297.0,
        unit: Unit::Mm,
        bleed_mm: 3.0,
        safe_mm: 5.0,
        dpi: 300,
        category: "print",
    },
    ArtboardPreset {
        id: "a4-landscape",
        name: "A4 Landscape",
        width_mm: 297.0,
        height_mm: 210.0,
        unit: Unit::Mm,
        bleed_mm: 3.0,
        safe_mm: 5.0,
        dpi: 300,
        category: "print",
    },
    ArtboardPreset {
        id: "a3-portrait",
        name: "A3 Portrait",
        width_mm: 297.0,
        height_mm: 420.0,
        unit: Unit::Mm,
        bleed_mm: 3.0,
        safe_mm: 6.0,
        dpi: 300,
        category: "print",
    },
    ArtboardPreset {
        id: "letter",
        name: "US Letter",
        width_mm: 215.9,
        height_mm: 279.4,
        unit: Unit::Mm,
        bleed_mm: 3.175,
        safe_mm: 5.0,
        dpi: 300,
        category: "print",
    },
    ArtboardPreset {
        id: "poster-a2",
        name: "Poster A2",
        width_mm: 420.0,
        height_mm: 594.0,
        unit: Unit::Mm,
        bleed_mm: 3.0,
        safe_mm: 10.0,
        dpi: 300,
        category: "print",
    },
    ArtboardPreset {
        id: "business-card",
        name: "Business Card",
        width_mm: 85.0,
        height_mm: 55.0,
        unit: Unit::Mm,
        bleed_mm: 3.0,
        safe_mm: 4.0,
        dpi: 300,
        category: "print",
    },
    ArtboardPreset {
        id: "ig-post",
        name: "Instagram Post",
        width_mm: 1080.0,
        height_mm: 1080.0,
        unit: Unit::Px,
        bleed_mm: 0.0,
        safe_mm: 64.0,
        dpi: 72,
        category: "social",
    },
    ArtboardPreset {
        id: "ig-story",
        name: "Instagram Story",
        width_mm: 1080.0,
        height_mm: 1920.0,
        unit: Unit::Px,
        bleed_mm: 0.0,
        safe_mm: 96.0,
        dpi: 72,
        category: "social",
    },
    ArtboardPreset {
        id: "slide-16x9",
        name: "Slide 16:9",
        width_mm: 1920.0,
        height_mm: 1080.0,
        unit: Unit::Px,
        bleed_mm: 0.0,
        safe_mm: 64.0,
        dpi: 72,
        category: "screen",
    },
    ArtboardPreset {
        id: "web-1440",
        name: "Web 1440",
        width_mm: 1440.0,
        height_mm: 900.0,
        unit: Unit::Px,
        bleed_mm: 0.0,
        safe_mm: 0.0,
        dpi: 72,
        category: "screen",
    },
    ArtboardPreset {
        id: "mobile-390",
        name: "Mobile 390",
        width_mm: 390.0,
        height_mm: 844.0,
        unit: Unit::Px,
        bleed_mm: 0.0,
        safe_mm: 16.0,
        dpi: 72,
        category: "screen",
    },
    ArtboardPreset {
        id: "tablet-834",
        name: "Tablet 834",
        width_mm: 834.0,
        height_mm: 1112.0,
        unit: Unit::Px,
        bleed_mm: 0.0,
        safe_mm: 24.0,
        dpi: 72,
        category: "screen",
    },
];

pub fn preset(id: &str) -> Option<&'static ArtboardPreset> {
    ARTBOARD_PRESETS.iter().find(|entry| entry.id == id)
}

impl ArtboardSpec {
    pub fn from_preset(id: &str) -> Option<Self> {
        let preset = preset(id)?;
        Some(Self {
            width_mm: preset.width_mm,
            height_mm: preset.height_mm,
            unit: preset.unit,
            bleed_mm: preset.bleed_mm,
            safe_mm: preset.safe_mm,
            dpi: preset.dpi,
            preset_id: Some(preset.id.to_string()),
            color_space: crate::model::ColorSpace::Srgb,
            mode: if preset.category == "print" {
                ArtboardMode::Print
            } else {
                ArtboardMode::Screen
            },
        })
    }
}
