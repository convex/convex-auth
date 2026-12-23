use scrypt::{Params, scrypt};

const LOG_N: u8 = 14;
const R: u32 = 16;
const P: u32 = 1;
const KEY_LEN: usize = 64;

fn derive(password: &[u8], salt: &[u8]) -> [u8; KEY_LEN] {
    let params = Params::new(LOG_N, R, P, KEY_LEN).expect("valid scrypt parameters");
    let mut key = [0; KEY_LEN];
    scrypt(password, salt, &params, &mut key).expect("valid scrypt output length");
    key
}

/// Allocates a zeroed buffer of `len` bytes for the host to fill.
#[unsafe(no_mangle)]
pub extern "C" fn alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0; len].into_boxed_slice()).cast()
}

/// Returns a pointer to the derived key, which is `KEY_LEN` bytes long.
///
/// # Safety
///
/// Each pointer must come from [`alloc`], called with the matching length.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn derive_key(
    password: *const u8,
    password_len: usize,
    salt: *const u8,
    salt_len: usize,
) -> *const u8 {
    let (password, salt) = unsafe {
        (
            std::slice::from_raw_parts(password, password_len),
            std::slice::from_raw_parts(salt, salt_len),
        )
    };
    Box::into_raw(Box::new(derive(password, salt))).cast()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|byte| format!("{byte:02x}")).collect()
    }

    #[test]
    fn matches_lucia() {
        let key = derive(
            b"correct horse battery staple",
            b"c4035d165367070061094d44d4c85d35",
        );
        assert_eq!(
            hex(&key),
            "3bd54bf398bf42c31aceeef6793cfb8f6b8e7b64ab3ea3f745b96e3dd380ce24\
             f51b0db14a8ed8360f4227d42ccbe9d2ad227b49fb2fec4ac100806debe37eba"
        );
    }

    #[test]
    fn derives_through_the_exported_interface() {
        let (password, salt) = (b"password", b"salt");
        let key = unsafe {
            let password_ptr = alloc(password.len());
            let salt_ptr = alloc(salt.len());
            password_ptr.copy_from_nonoverlapping(password.as_ptr(), password.len());
            salt_ptr.copy_from_nonoverlapping(salt.as_ptr(), salt.len());
            let key = derive_key(password_ptr, password.len(), salt_ptr, salt.len());
            std::slice::from_raw_parts(key, KEY_LEN)
        };
        assert_eq!(key, derive(password, salt));
    }
}
