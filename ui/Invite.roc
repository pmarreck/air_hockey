## Reading a pairing code from what a player pasted or scanned: the code on
## its own, or a link whose fragment carries it, as `o=` for an invite (the
## host's offer) or `a=` for a reply (the guest's answer). web/codes.mjs
## writes the codes, which are base64url.
Invite :: [].{

	## The invite code in `text`.
	offer : Str -> Try(Str, [NoCode])
	offer = |text| code(text, "o=")

	## The reply code in `text`.
	reply : Str -> Try(Str, [NoCode])
	reply = |text| code(text, "a=")
}

code : Str, Str -> Try(Str, [NoCode])
code = |text, key| {
	trimmed = text.trim()
	if valid(trimmed) {
		return Ok(trimmed)
	}
	# As in a URL: the fragment starts at the first `#`.
	fragment = Str.join_with(trimmed.split_on("#").drop_first(1), "#")
	match fragment.split_on("&").keep_if(|field| field.starts_with(key)).first() {
		Ok(field) => {
			candidate = field.drop_prefix(key)
			if (valid(candidate)) Ok(candidate) else Err(NoCode)
		}
		Err(_) => Err(NoCode)
	}
}

## A plausible code: 60 to 400 characters of base64url. The shortest real code,
## with one candidate and a four-character ICE login, has about 100.
valid : Str -> Bool
valid = |text| {
	bytes = text.to_utf8()
	bytes.len() >= 60 and bytes.len() <= 400 and bytes.keep_if(|b| !code_byte(b)).len() == 0
}

## Letters, digits, `-` and `_`.
code_byte : U8 -> Bool
code_byte = |b| (b >= 97 and b <= 122) or (b >= 65 and b <= 90) or (b >= 48 and b <= 57) or b == 45 or b == 95

sample : Str
sample = "AQMEVEhzNRhDNXVDSG0vWjRVdlNXcEtkVGNLdEZWR2E9Q7NYwPm1DA9FfxUEiYZ-SgyTdVRFfFpCMWrp4lyXigEC7bgkjYUZRkm-QwM3Y1zam9Qg"

expect Invite.offer(sample) == Ok(sample)
expect Invite.offer("  ${sample}\n") == Ok(sample)
expect Invite.offer("https://table.example/air_hockey/#o=${sample}") == Ok(sample)
expect Invite.reply("https://table.example/#a=${sample}") == Ok(sample)
expect Invite.reply("https://table.example/#x=1&a=${sample}") == Ok(sample)
# A link carries only the kind of code it names.
expect Invite.reply("https://table.example/#o=${sample}") == Err(NoCode)
expect Invite.offer("https://table.example/?o=${sample}") == Err(NoCode)
expect Invite.offer("https://table.example/#o=short") == Err(NoCode)
expect Invite.offer("${sample}!") == Err(NoCode)
expect Invite.offer("") == Err(NoCode)
