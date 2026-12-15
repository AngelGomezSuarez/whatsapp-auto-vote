# Ejecutar en Windows PowerShell desde la raiz del proyecto.
# Crea archivos privados sin instalar certificados en Windows.
$ErrorActionPreference = 'Stop'
$dir = Join-Path (Get-Location) 'data'
[IO.Directory]::CreateDirectory($dir) | Out-Null
$crt = Join-Path $dir 'panel.crt'
$pfx = Join-Path $dir 'panel.pfx'
if ((Test-Path $crt) -or (Test-Path $pfx)) {
  throw 'Ya existe un certificado. No se ha reemplazado.'
}

$dns = 'panel.autovote.test'
$rsa = [Security.Cryptography.RSA]::Create(3072)
try {
  $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new(
    "CN=$dns", $rsa, [Security.Cryptography.HashAlgorithmName]::SHA256,
    [Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $names = [Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
  $names.AddDnsName($dns)
  $request.CertificateExtensions.Add($names.Build())
  $request.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false,$false,0,$true))
  $now = [DateTimeOffset]::UtcNow
  $cert = $request.CreateSelfSigned($now.AddMinutes(-5), $now.AddDays(365))
  try {
    $encoded = [Convert]::ToBase64String($cert.RawData, [Base64FormattingOptions]::InsertLineBreaks)
    [IO.File]::WriteAllLines($crt, @('-----BEGIN CERTIFICATE-----',$encoded,'-----END CERTIFICATE-----'), [Text.Encoding]::ASCII)
    [IO.File]::WriteAllBytes($pfx, $cert.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pfx, ''))
    Write-Output 'Listo. Conserva panel.crt en el ordenador y protege panel.pfx como una clave privada.'
  } finally { $cert.Dispose() }
} finally { $rsa.Dispose() }
