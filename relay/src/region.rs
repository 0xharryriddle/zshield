pub fn get_region_label() -> String {
    std::env::var("ZSHIELD_REGION").unwrap_or_else(|_| "unknown".to_string())
}

#[cfg(test)]
mod region_tests {
    use super::*;

    #[test]
    fn region_label_reads_from_env() {
        std::env::set_var("ZSHIELD_REGION", "us-east-1");
        let region = get_region_label();
        assert_eq!(region, "us-east-1");
        std::env::remove_var("ZSHIELD_REGION");
    }

    #[test]
    fn region_label_defaults_to_unknown() {
        std::env::remove_var("ZSHIELD_REGION");
        let region = get_region_label();
        assert_eq!(region, "unknown");
    }
}
