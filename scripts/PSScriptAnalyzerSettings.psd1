@{
  # The default rules plus the formatting rules enabled below.
  IncludeDefaultRules = $true
  ExcludeRules = @(
    # Setup scripts talk to the person running them.
    'PSAvoidUsingWriteHost'
  )
  Rules = @{
    PSPlaceOpenBrace = @{
      Enable = $true
      OnSameLine = $true
      NewLineAfter = $true
      IgnoreOneLineBlock = $true
    }
    PSUseConsistentIndentation = @{
      Enable = $true
      Kind = 'space'
      IndentationSize = 2
    }
    PSUseConsistentWhitespace = @{
      Enable = $true
    }
  }
}
