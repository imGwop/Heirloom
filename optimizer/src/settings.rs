//! Engine-wide settings, changed through `/system/setSettings`.

use serde_json::Value;

use crate::wire::field;

/// The settings in effect. Small and `Copy`, so a calculation or a search takes its own copy up front.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Settings {
    /// Unequipping a piece through the engine also unlocks it.
    pub unlock_on_unequip: bool,
    /// The Rage set adds 30% to the damage ratings.
    pub rage_set: bool,
    /// The Penetration set multiplies the damage ratings.
    pub penetration_set: bool,
    /// The Fervor set adds 20% to the damage ratings.
    pub fervor_set: bool,
    /// The enemy defense the damage ratings assume.
    pub target_defense: i32,
    /// How many results a search may keep.
    pub max_results: i32,
    /// Asked for by the app; this engine has no GPU search.
    pub gpu: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            unlock_on_unequip: false,
            rage_set: true,
            penetration_set: true,
            fervor_set: true,
            target_defense: 1500,
            max_results: 5_000_000,
            gpu: true,
        }
    }
}

impl Settings {
    /// Applies a `/system/setSettings` body. A yes/no setting that is missing becomes "no"; a number that is
    /// missing stays as it was.
    pub fn apply(&mut self, body: &Value) -> Result<(), String> {
        let unlock_on_unequip = field::<bool>(body, "settingUnlockOnUnequip")?;
        let rage_set = field::<bool>(body, "settingRageSet")?;
        let penetration_set = field::<bool>(body, "settingPenSet")?;
        let fervor_set = field::<bool>(body, "settingFervorSet")?;
        let gpu = field::<bool>(body, "settingGpu")?;
        let max_results = field::<Option<i32>>(body, "settingMaxResults")?;
        let target_defense = field::<Option<i32>>(body, "settingPenDefense")?;

        // Quirk: a yes/no setting left out of the request is turned off, not left alone
        self.unlock_on_unequip = unlock_on_unequip;
        self.rage_set = rage_set;
        self.penetration_set = penetration_set;
        self.fervor_set = fervor_set;
        self.gpu = gpu;
        if let Some(limit) = max_results {
            self.max_results = limit.clamp(10_000, 100_000_000);
        }
        if let Some(defense) = target_defense {
            self.target_defense = defense.clamp(0, 10_000);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn defaults_hold_until_the_first_change() {
        let settings = Settings::default();
        assert!(settings.rage_set && settings.penetration_set && settings.fervor_set && settings.gpu);
        assert!(!settings.unlock_on_unequip);
        assert_eq!((settings.target_defense, settings.max_results), (1500, 5_000_000));
    }

    #[test]
    fn missing_flags_turn_off_and_missing_numbers_stay() {
        let mut settings = Settings::default();
        settings
            .apply(&json!({ "settingRageSet": true, "settingUnlockOnUnequip": "true" }))
            .unwrap();
        assert!(settings.rage_set && settings.unlock_on_unequip);
        assert!(!settings.penetration_set && !settings.fervor_set && !settings.gpu);
        assert_eq!((settings.target_defense, settings.max_results), (1500, 5_000_000));
    }

    #[test]
    fn numbers_are_held_within_their_ranges() {
        let mut settings = Settings::default();
        settings
            .apply(&json!({ "settingMaxResults": 5, "settingPenDefense": 99999 }))
            .unwrap();
        assert_eq!((settings.target_defense, settings.max_results), (10_000, 10_000));
        settings
            .apply(&json!({ "settingMaxResults": 2_000_000_000, "settingPenDefense": -4 }))
            .unwrap();
        assert_eq!((settings.target_defense, settings.max_results), (0, 100_000_000));
        assert!(settings.apply(&json!({ "settingPenDefense": 1.5 })).is_err());
        assert!(settings.apply(&json!(null)).is_err());
    }
}
