//! How values travel as JSON.
//!
//! Requests are read leniently (a whole number may arrive as `15`, `15.0` or `"15"`; an unknown set name is
//! simply no set) and replies are written tersely (values that are not there are left out of objects).
//! [`Wire`] says how one kind of value is read and written; the [`record!`] macro builds a struct whose fields
//! each name their JSON key, and [`names!`] builds an enumeration that travels as fixed text.

use serde_json::{Number, Value};

/// A value that can sit in a JSON object field or array element.
pub trait Wire: Sized {
    /// The value a field takes when its key is missing or holds `null`.
    fn absent() -> Self;
    /// Reads a value that is present and not `null`.
    fn read(value: &Value) -> Result<Self, String>;
    /// The JSON to write, or `None` to leave the field out (inside an array `None` is written as `null`).
    fn write(&self) -> Option<Value>;
}

fn whole_from_f64(number: f64) -> Result<i32, String> {
    if number.fract() == 0.0 && (-2147483648.0..=2147483647.0).contains(&number) {
        Ok(number as i32)
    } else {
        Err(format!("{number} is not a whole number that fits in 32 bits"))
    }
}

/// Reads a whole number: an integer, a number with no fraction, or text holding either.
pub fn whole(value: &Value) -> Result<i32, String> {
    match value {
        Value::Number(number) => match number.as_i64() {
            Some(exact) => i32::try_from(exact).map_err(|_| format!("{exact} does not fit in 32 bits")),
            None if number.is_u64() => Err(format!("{number} does not fit in 32 bits")),
            None => whole_from_f64(number.as_f64().unwrap_or(f64::NAN)),
        },
        Value::String(text) => {
            let text = text.trim();
            if let Ok(exact) = text.parse::<i64>() {
                i32::try_from(exact).map_err(|_| format!("{exact} does not fit in 32 bits"))
            } else if let Ok(number) = text.parse::<f64>() {
                whole_from_f64(number)
            } else {
                Err(format!("\"{text}\" is not a whole number"))
            }
        }
        other => Err(format!("expected a whole number, found {}", kind(other))),
    }
}

/// Reads a 32-bit float: the number is taken at 64 bits first and then narrowed, which is not always the same
/// as reading the text straight to 32 bits.
pub fn float(value: &Value) -> Result<f32, String> {
    match value {
        Value::Number(number) => Ok(number.as_f64().unwrap_or(f64::NAN) as f32),
        Value::String(text) => text
            .trim()
            .parse::<f64>()
            .map(|wide| wide as f32)
            .map_err(|_| format!("\"{text}\" is not a number")),
        other => Err(format!("expected a number, found {}", kind(other))),
    }
}

/// Reads a yes/no value: `true`, `false`, or text that is "true" in any letter case.
pub fn flag(value: &Value) -> Result<bool, String> {
    match value {
        Value::Bool(on) => Ok(*on),
        Value::String(text) => Ok(text.eq_ignore_ascii_case("true")),
        other => Err(format!("expected true or false, found {}", kind(other))),
    }
}

/// Reads text; a bare number or boolean is kept as the text it was written with.
pub fn text(value: &Value) -> Result<String, String> {
    match value {
        Value::String(text) => Ok(text.clone()),
        Value::Number(number) => Ok(number.to_string()),
        Value::Bool(on) => Ok(on.to_string()),
        other => Err(format!("expected text, found {}", kind(other))),
    }
}

/// Writes a 32-bit float as the shortest decimal that reads back to the same 32-bit float, so the float
/// nearest 10.8 comes out as `10.8` and not as its 64-bit expansion `10.800000190734863`.
pub fn float_json(number: f32) -> Value {
    if !number.is_finite() {
        // JSON has no way to write these
        return Value::from(0);
    }
    if number == (number as i32) as f32 {
        return Value::from(number as i32);
    }
    // Rust prints an f32 with the fewest digits that identify it; read as an f64, those digits print unchanged
    let shortest = number.to_string();
    match shortest.parse::<f64>().ok().and_then(Number::from_f64) {
        Some(wide) => Value::Number(wide),
        None => Value::from(0),
    }
}

/// What a JSON value is, for error messages.
pub fn kind(value: &Value) -> &'static str {
    match value {
        Value::Null => "null",
        Value::Bool(_) => "true/false",
        Value::Number(_) => "a number",
        Value::String(_) => "text",
        Value::Array(_) => "a list",
        Value::Object(_) => "an object",
    }
}

impl Wire for i32 {
    fn absent() -> Self {
        0
    }
    fn read(value: &Value) -> Result<Self, String> {
        whole(value)
    }
    fn write(&self) -> Option<Value> {
        Some(Value::from(*self))
    }
}

impl Wire for f32 {
    fn absent() -> Self {
        0.0
    }
    fn read(value: &Value) -> Result<Self, String> {
        float(value)
    }
    fn write(&self) -> Option<Value> {
        Some(float_json(*self))
    }
}

impl Wire for bool {
    fn absent() -> Self {
        false
    }
    fn read(value: &Value) -> Result<Self, String> {
        flag(value)
    }
    fn write(&self) -> Option<Value> {
        Some(Value::Bool(*self))
    }
}

impl Wire for Option<i32> {
    fn absent() -> Self {
        None
    }
    fn read(value: &Value) -> Result<Self, String> {
        whole(value).map(Some)
    }
    fn write(&self) -> Option<Value> {
        self.map(Value::from)
    }
}

impl Wire for Option<f32> {
    fn absent() -> Self {
        None
    }
    fn read(value: &Value) -> Result<Self, String> {
        float(value).map(Some)
    }
    fn write(&self) -> Option<Value> {
        self.map(float_json)
    }
}

impl Wire for Option<bool> {
    fn absent() -> Self {
        None
    }
    fn read(value: &Value) -> Result<Self, String> {
        flag(value).map(Some)
    }
    fn write(&self) -> Option<Value> {
        self.map(Value::Bool)
    }
}

impl Wire for Option<String> {
    fn absent() -> Self {
        None
    }
    fn read(value: &Value) -> Result<Self, String> {
        text(value).map(Some)
    }
    fn write(&self) -> Option<Value> {
        self.as_ref().map(|text| Value::String(text.clone()))
    }
}

/// A value the engine only keeps for the app and hands back as it came.
impl Wire for Option<Value> {
    fn absent() -> Self {
        None
    }
    fn read(value: &Value) -> Result<Self, String> {
        Ok(Some(value.clone()))
    }
    fn write(&self) -> Option<Value> {
        self.clone()
    }
}

fn read_list<T: Wire>(value: &Value) -> Result<Vec<T>, String> {
    let Value::Array(elements) = value else {
        return Err(format!("expected a list, found {}", kind(value)));
    };
    elements
        .iter()
        .enumerate()
        .map(|(position, element)| match element {
            Value::Null => Ok(T::absent()),
            present => T::read(present).map_err(|error| format!("[{position}]: {error}")),
        })
        .collect()
}

fn write_list<T: Wire>(elements: &[T]) -> Value {
    Value::Array(
        elements
            .iter()
            .map(|element| element.write().unwrap_or(Value::Null))
            .collect(),
    )
}

/// A list that is always there: missing means empty.
impl<T: Wire> Wire for Vec<T> {
    fn absent() -> Self {
        Vec::new()
    }
    fn read(value: &Value) -> Result<Self, String> {
        read_list(value)
    }
    fn write(&self) -> Option<Value> {
        Some(write_list(self))
    }
}

/// A list that may be missing altogether.
impl<T: Wire> Wire for Option<Vec<T>> {
    fn absent() -> Self {
        None
    }
    fn read(value: &Value) -> Result<Self, String> {
        read_list(value).map(Some)
    }
    fn write(&self) -> Option<Value> {
        self.as_ref().map(|elements| write_list(elements))
    }
}

/// Reads one field of a request body. A missing or `null` field gives the type's absent value.
pub fn field<T: Wire>(body: &Value, key: &str) -> Result<T, String> {
    let Value::Object(fields) = body else {
        return Err(format!("The request needs a JSON object, found {}", kind(body)));
    };
    match fields.get(key) {
        None | Some(Value::Null) => Ok(T::absent()),
        Some(present) => T::read(present).map_err(|error| format!("{key}: {error}")),
    }
}

/// Reads a field of a request body that must be there.
pub fn required<T>(body: &Value, key: &str) -> Result<T, String>
where
    Option<T>: Wire,
{
    field::<Option<T>>(body, key)?.ok_or_else(|| format!("The request has no \"{key}\""))
}

/// Defines an enumeration that travels as fixed text. Text that names no variant reads as "not there".
macro_rules! names {
    ($(#[$meta:meta])* pub enum $name:ident { $($variant:ident = $text:literal),* $(,)? }) => {
        $(#[$meta])*
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
        pub enum $name { $($variant),* }

        #[allow(dead_code)]
        impl $name {
            /// Every variant, in numbering order.
            pub const ALL: &'static [$name] = &[$($name::$variant),*];

            /// The text this variant travels as.
            pub fn name(self) -> &'static str {
                match self { $($name::$variant => $text),* }
            }

            pub fn from_name(text: &str) -> Option<Self> {
                match text { $($text => Some($name::$variant),)* _ => None }
            }

            /// The variant's number, from 0.
            pub fn index(self) -> usize {
                self as usize
            }
        }

        impl $crate::wire::Wire for Option<$name> {
            fn absent() -> Self {
                None
            }
            fn read(value: &serde_json::Value) -> Result<Self, String> {
                match value {
                    serde_json::Value::String(text) => Ok($name::from_name(text)),
                    serde_json::Value::Number(_) | serde_json::Value::Bool(_) => Ok(None),
                    other => Err(format!("expected a name, found {}", $crate::wire::kind(other))),
                }
            }
            fn write(&self) -> Option<serde_json::Value> {
                self.map(|named| serde_json::Value::String(named.name().to_string()))
            }
        }
    };
}

/// Defines a struct that travels as a JSON object. Each field names its JSON key:
///
/// ```ignore
/// record! {
///     pub struct Example {
///         pub level: Option<i32> = "level",
///         pub ceiling: i32 = "max" [default = i32::MAX],     // used when the key is missing or null
///         pub rate: Option<f32> = "rate" [missing = Some(0.0)], // used when the key is missing; null is None
///     }
/// }
/// ```
///
/// The struct gets `from_json`, `to_json`, a `Default` that is the same as reading `{}`, and [`Wire`] both
/// for itself and for `Option` of itself. Keys that are not listed are ignored on reading and so are not kept.
macro_rules! record {
    (
        $(#[$meta:meta])*
        pub struct $name:ident {
            $( $(#[$field_meta:meta])* pub $field:ident : $kind:ty = $key:literal $([$($option:tt)*])? ),* $(,)?
        }
    ) => {
        $(#[$meta])*
        #[derive(Clone, Debug, PartialEq)]
        pub struct $name {
            $( $(#[$field_meta])* pub $field: $kind ),*
        }

        #[allow(dead_code)]
        impl $name {
            pub fn from_json(value: &serde_json::Value) -> Result<Self, String> {
                let serde_json::Value::Object(fields) = value else {
                    return Err(format!("expected an object, found {}", $crate::wire::kind(value)));
                };
                Ok($name {
                    $( $field: record!(@read fields, $kind, $key $(, $($option)*)?) ),*
                })
            }

            pub fn to_json(&self) -> serde_json::Value {
                let mut fields = serde_json::Map::new();
                $(
                    if let Some(value) = $crate::wire::Wire::write(&self.$field) {
                        fields.insert($key.to_string(), value);
                    }
                )*
                serde_json::Value::Object(fields)
            }
        }

        impl Default for $name {
            fn default() -> Self {
                $name {
                    $( $field: record!(@missing $kind $(, $($option)*)?) ),*
                }
            }
        }

        impl $crate::wire::Wire for $name {
            fn absent() -> Self {
                $name::default()
            }
            fn read(value: &serde_json::Value) -> Result<Self, String> {
                $name::from_json(value)
            }
            fn write(&self) -> Option<serde_json::Value> {
                Some(self.to_json())
            }
        }

        impl $crate::wire::Wire for Option<$name> {
            fn absent() -> Self {
                None
            }
            fn read(value: &serde_json::Value) -> Result<Self, String> {
                $name::from_json(value).map(Some)
            }
            fn write(&self) -> Option<serde_json::Value> {
                self.as_ref().map($name::to_json)
            }
        }
    };

    (@missing $kind:ty) => { <$kind as $crate::wire::Wire>::absent() };
    (@missing $kind:ty, default = $value:expr) => { $value };
    (@missing $kind:ty, missing = $value:expr) => { $value };

    (@null $kind:ty) => { <$kind as $crate::wire::Wire>::absent() };
    (@null $kind:ty, default = $value:expr) => { $value };
    (@null $kind:ty, missing = $value:expr) => { <$kind as $crate::wire::Wire>::absent() };

    (@read $fields:ident, $kind:ty, $key:literal $(, $($option:tt)*)?) => {
        match $fields.get($key) {
            None => record!(@missing $kind $(, $($option)*)?),
            Some(serde_json::Value::Null) => record!(@null $kind $(, $($option)*)?),
            Some(present) => <$kind as $crate::wire::Wire>::read(present)
                .map_err(|error| format!("{}: {}", $key, error))?,
        }
    };
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn whole_numbers_are_read_leniently() {
        assert_eq!(whole(&json!(15)), Ok(15));
        assert_eq!(whole(&json!(15.0)), Ok(15));
        assert_eq!(whole(&json!("6")), Ok(6));
        assert_eq!(whole(&json!("6.0")), Ok(6));
        assert_eq!(whole(&json!(-2147483648i64)), Ok(i32::MIN));
        assert!(whole(&json!(15.5)).is_err());
        assert!(whole(&json!(2147483648i64)).is_err());
        assert!(whole(&json!(true)).is_err());
        assert!(whole(&json!("six")).is_err());
        assert!(whole(&json!([1])).is_err());
    }

    #[test]
    fn floats_are_narrowed_from_64_bits() {
        assert_eq!(float(&json!(10.8)), Ok(10.8f32));
        assert_eq!(float(&json!("2.5")), Ok(2.5f32));
        assert_eq!(float(&json!(3)), Ok(3.0f32));
        assert!(float(&json!(false)).is_err());
    }

    #[test]
    fn flags_and_text_accept_their_stand_ins() {
        assert_eq!(flag(&json!(true)), Ok(true));
        assert_eq!(flag(&json!("TRUE")), Ok(true));
        assert_eq!(flag(&json!("yes")), Ok(false));
        assert!(flag(&json!(1)).is_err());
        assert_eq!(text(&json!(12345)), Ok("12345".to_string()));
        assert_eq!(text(&json!(true)), Ok("true".to_string()));
        assert_eq!(text(&json!("abc")), Ok("abc".to_string()));
        assert!(text(&json!({})).is_err());
    }

    #[test]
    fn floats_are_written_at_their_shortest() {
        assert_eq!(float_json(10.8f32).to_string(), "10.8");
        assert_eq!(float_json(0.1f32).to_string(), "0.1");
        assert_eq!(float_json(13.0f32).to_string(), "13");
        assert_eq!(float_json(-2.5f32).to_string(), "-2.5");
        assert_eq!(float_json(1.2345678f32).to_string(), "1.2345678");
        assert_eq!(float_json(16777217.0f32 * 3.0).to_string(), "50331648");
        // Whatever is written must read back to the very same float
        for sample in [
            0.3f32,
            1.0 / 3.0,
            123456.79,
            9.3,
            0.00283333,
            7.0e-10,
            1.0e-7,
            2.0e20,
            3.4e38,
        ] {
            let written = float_json(sample).to_string();
            assert_eq!(written.parse::<f64>().unwrap() as f32, sample, "{written}");
            assert!(written.len() <= 13, "{written}");
        }
    }

    #[test]
    fn lists_keep_their_gaps() {
        let read: Option<Vec<Option<String>>> = field(&json!({ "ids": ["a", null, 7] }), "ids").unwrap();
        assert_eq!(read, Some(vec![Some("a".to_string()), None, Some("7".to_string())]));
        assert_eq!(read.write(), Some(json!(["a", null, "7"])));
        assert!(field::<Option<Vec<Option<String>>>>(&json!({ "ids": "a" }), "ids").is_err());
        assert_eq!(field::<Option<Vec<i32>>>(&json!({ "ids": null }), "ids"), Ok(None));
        assert!(required::<Vec<i32>>(&json!({}), "ids").is_err());
        assert!(field::<i32>(&json!(null), "ids").is_err());
    }
}
